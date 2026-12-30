"""Aggiunge al giudice le uscite che servono al resto dell'app, senza una seconda rete.

Uso: python -I tools/ai/expose_features.py <charm.onnx> <out.onnx>

features  [b,768]     cio' che entra nella testa del voto: ci lavora la pagella
tokens    [b,t,384]   descrizione di ogni tassello: la prima componente principale isola il soggetto
attention [b,t]       quanto il giudice guarda ogni tassello (media degli strati 9 e 10)
"""
import sys

import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper

model = onnx.load(sys.argv[1])
graph = model.graph
head = next(node for node in graph.node if node.op_type == "Gemm")
last_norm = [node for node in graph.node if node.op_type == "LayerNormalization"][-1]
softmax = [node for node in graph.node if node.op_type == "Softmax" and "attention" in node.output[0]]
assert len(softmax) == 12, len(softmax)

graph.initializer.append(numpy_helper.from_array(np.array(0, np.int64), "cls_index"))
graph.initializer.append(numpy_helper.from_array(np.array([1], np.int64), "heads_axis"))
graph.initializer.append(numpy_helper.from_array(np.array(0.5, np.float32), "one_half"))
graph.node.append(helper.make_node("Identity", [head.input[0]], ["features"], name="features_out"))
graph.node.append(helper.make_node("Identity", [last_norm.output[0]], ["tokens"], name="tokens_out"))
for layer in (9, 10):
    graph.node.append(helper.make_node("Gather", [softmax[layer].output[0], "cls_index"], [f"look_{layer}"], name=f"look_{layer}", axis=2))
    graph.node.append(helper.make_node("ReduceMean", [f"look_{layer}", "heads_axis"], [f"looks_{layer}"], name=f"looks_{layer}", keepdims=0))
graph.node.append(helper.make_node("Add", ["looks_9", "looks_10"], ["looks"], name="looks"))
graph.node.append(helper.make_node("Mul", ["looks", "one_half"], ["attention"], name="attention_out"))
graph.output.append(helper.make_tensor_value_info("features", TensorProto.FLOAT, ["batch", 768]))
graph.output.append(helper.make_tensor_value_info("tokens", TensorProto.FLOAT, ["batch", "tokens", 384]))
graph.output.append(helper.make_tensor_value_info("attention", TensorProto.FLOAT, ["batch", "tokens"]))
onnx.checker.check_model(model)
onnx.save(model, sys.argv[2])
print("uscite:", [o.name for o in graph.output])
