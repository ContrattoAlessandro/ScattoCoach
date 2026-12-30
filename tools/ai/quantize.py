"""Comprime un modello ONNX per il browser: pesi MatMul a 4 o 8 bit, resto in fp16.

Uso: python -I tools/ai/quantize.py <in.onnx> <out.onnx> [--bits 4|8] [--block 32]
        [--asym] [--fp16] [--keep-float NOME ...] [--inputs a,b --outputs c,d]

Scrive nodi com.microsoft.MatMulNBits (supportati da onnxruntime-web sia su WebGPU
sia su WASM). La quantizzazione e' fatta qui in numpy, senza dipendenze extra.
"""
import argparse
from pathlib import Path

import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper


def quantize_blocks(weight, bits, block, symmetric):
    """weight [K,N] -> (blob uint8 [N, blocchi, byte], scale [N*blocchi], zero point | None)"""
    k, n = weight.shape
    blocks = (k + block - 1) // block
    padded = np.zeros((n, blocks * block), np.float32)
    padded[:, :k] = weight.T
    cells = padded.reshape(n, blocks, block)
    half, top = 1 << (bits - 1), (1 << bits) - 1
    if symmetric:
        # Il valore di modulo massimo va su -half: usa tutto l'intervallo disponibile.
        index = np.abs(cells).argmax(axis=2)
        peak = np.take_along_axis(cells, index[..., None], axis=2)[..., 0]
        scale = peak / -half
        zero = None
        safe = np.where(scale == 0, 1, scale)
        q = np.clip(np.rint(cells / safe[..., None]) + half, 0, top).astype(np.uint8)
    else:
        low, high = np.minimum(cells.min(2), 0), np.maximum(cells.max(2), 0)
        scale = (high - low) / top
        safe = np.where(scale == 0, 1, scale)
        zero = np.clip(np.rint(-low / safe), 0, top).astype(np.uint8)
        q = np.clip(np.rint(cells / safe[..., None]) + zero[..., None], 0, top).astype(np.uint8)
    if bits == 4:
        q = q[..., 0::2] | (q[..., 1::2] << 4)
        if zero is not None:
            row = np.zeros((n, (blocks + 1) // 2 * 2), np.uint8)
            row[:, :blocks] = zero
            zero = row[:, 0::2] | (row[:, 1::2] << 4)
    return q, scale.astype(np.float32).reshape(-1), None if zero is None else zero.reshape(-1)


def quantize_matmuls(model, bits, block, symmetric, keep_float=(), min_size=4096):
    graph = model.graph
    weights = {t.name: t for t in graph.initializer}
    done, count, nodes = {}, 0, []
    for node in graph.node:
        tensor = weights.get(node.input[1]) if node.op_type == "MatMul" else None
        if (
            tensor is None
            or tensor.data_type != TensorProto.FLOAT
            or len(tensor.dims) != 2
            or np.prod(tensor.dims) < min_size
            or any(key in node.name for key in keep_float)
        ):
            nodes.append(node)
            continue
        k, n = tensor.dims
        if tensor.name not in done:
            blob, scale, zero = quantize_blocks(numpy_helper.to_array(tensor), bits, block, symmetric)
            names = [f"{tensor.name}_q{bits}", f"{tensor.name}_scale"]
            graph.initializer.append(numpy_helper.from_array(blob, names[0]))
            graph.initializer.append(numpy_helper.from_array(scale, names[1]))
            if zero is not None:
                names.append(f"{tensor.name}_zp")
                graph.initializer.append(numpy_helper.from_array(zero, names[2]))
            done[tensor.name] = names
        nodes.append(helper.make_node(
            "MatMulNBits", [node.input[0], *done[tensor.name]], node.output, name=f"{node.name}_nbits",
            domain="com.microsoft", K=int(k), N=int(n), bits=bits, block_size=block, accuracy_level=4))
        count += 1
    del graph.node[:]
    graph.node.extend(nodes)
    used = {name for node in graph.node for name in node.input}
    kept = [t for t in graph.initializer if t.name in used]
    del graph.initializer[:]
    graph.initializer.extend(kept)
    if not any(o.domain == "com.microsoft" for o in model.opset_import):
        model.opset_import.append(helper.make_opsetid("com.microsoft", 1))
    return count


def sort_nodes(graph):
    """Il convertitore fp16 accoda i Cast degli ingressi: rimette i nodi in ordine di dipendenza."""
    ready = {t.name for t in graph.initializer} | {i.name for i in graph.input} | {""}
    waiting, ordered = list(graph.node), []
    while waiting:
        rest = []
        for node in waiting:
            if all(name in ready for name in node.input):
                ordered.append(node)
                ready.update(node.output)
            else:
                rest.append(node)
        if len(rest) == len(waiting):
            raise ValueError("grafo ciclico o con ingressi mancanti")
        waiting = rest
    del graph.node[:]
    graph.node.extend(ordered)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("source")
    parser.add_argument("target")
    parser.add_argument("--bits", type=int, choices=(0, 4, 8), default=4)
    parser.add_argument("--block", type=int, default=32)
    parser.add_argument("--asym", action="store_true")
    parser.add_argument("--fp16", action="store_true")
    parser.add_argument("--keep-float", nargs="*", default=[])
    parser.add_argument("--inputs", default="")
    parser.add_argument("--outputs", default="")
    args = parser.parse_args()

    model = onnx.load(args.source)
    if args.inputs or args.outputs:
        extractor = onnx.utils.Extractor(model)
        model = extractor.extract_model(args.inputs.split(","), args.outputs.split(","))
    count = quantize_matmuls(model, args.bits, args.block, not args.asym, args.keep_float) if args.bits else 0
    if args.fp16:
        from onnxruntime.transformers.float16 import convert_float_to_float16
        model = convert_float_to_float16(model, keep_io_types=True, disable_shape_infer=True)
        sort_nodes(model.graph)
    onnx.checker.check_model(model)
    onnx.save(model, args.target)
    size = Path(args.target).stat().st_size / 1e6
    print(f"{Path(args.target).name}: {count} MatMul a {args.bits} bit, {size:.1f} MB")


if __name__ == "__main__":
    main()
