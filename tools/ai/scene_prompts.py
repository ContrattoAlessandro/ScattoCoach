"""Vettori di testo TinyCLIP per riconoscere scena, luce e risposte si'/no senza addestramento.

Uso: python -I tools/ai/scene_prompts.py <tinyclip.onnx> <tokenizer.json> <out.npz>
Ogni classe ha piu' frasi: nell'app conta log(media(exp(100 * somiglianza))) sulle frasi della
classe, che su 335 foto a tema sbaglia meno della media (87% contro 75%). Il file prodotto
finisce in src/ai/data/scene.json tramite train_heads.py.
"""
import sys

import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer

SCENES = {
    "person": ["a portrait photo of a person", "a close-up photo of a face", "a photo of a woman posing", "a photo of a man posing", "a selfie"],
    "child": ["a photo of a child", "a photo of a baby", "a photo of a little kid playing"],
    "group": ["a group photo of people", "a photo of friends together", "a photo of a family", "a photo of a crowd of people", "a photo of people walking"],
    "animal": ["a photo of a dog", "a photo of a cat", "a photo of a bird", "a photo of a bird flying in the sky",
               "a photo of birds on the water", "a wildlife photo of an animal", "a photo of a horse"],
    "food": ["a photo of food on a plate", "a photo of a dish at a restaurant", "a photo of a cake", "a photo of a drink on a table", "a photo of fruit"],
    "flower": ["a close-up photo of a flower", "a macro photo of a plant", "a macro photo of an insect", "a close-up photo of leaves"],
    "landscape": ["a landscape photo of mountains", "a photo of a field in the countryside", "a photo of a lake with trees", "a photo of a forest", "a photo of a river", "a photo of a snowy landscape"],
    "sea": ["a photo of the sea", "a photo of a beach", "a photo of waves on the coast"],
    "sunset": ["a photo of a sunset", "a photo of a sunrise over the horizon", "a photo of a colorful evening sky"],
    "architecture": ["a photo of a building facade", "a photo of a house", "a photo of a church", "a photo of a monument", "a photo of a bridge", "a photo of a skyscraper"],
    "street": ["a street photo in a city", "a photo of a narrow alley", "a photo of a busy road with cars", "a photo of a city skyline"],
    "interior": ["a photo of a room interior", "a photo of a living room", "a photo of an office desk", "a photo of a kitchen"],
    "object": ["a photo of an object on a table", "a product photo", "a still life photo", "a photo of a car", "a photo of a toy"],
    "document": ["a screenshot", "a photo of a document with text", "a photo of a computer screen", "a photo of a sign with text"],
}
LIGHTS = {
    "golden": ["a photo taken at golden hour with warm low sunlight", "a photo with warm evening sunlight"],
    "harsh": ["a photo taken in harsh midday sunlight with hard shadows", "a photo in bright direct sun with a blue sky"],
    "overcast": ["a photo taken on a cloudy overcast day", "a photo with flat grey light"],
    "backlit": ["a silhouette against a bright sky", "a backlit photo with the sun behind the subject"],
    "night": ["a photo taken at night", "a dark photo with city lights at night"],
    "indoor": ["a photo taken indoors with artificial light", "a photo lit by lamps inside a room"],
    "window": ["a photo lit by soft window light", "a studio photo with soft directional light"],
    "fog": ["a foggy misty photo", "a hazy atmospheric photo"],
}
# Domande si'/no: (frasi se e' vero, frasi se e' falso). Servono a non proporre cio' che la foto ha gia'
# e a non mandare vicino a una finestra chi sta all'aperto.
CONCEPTS = {
    "people": (["people walking in the distance", "a photo with people in it", "a crowd of people", "a person standing in a landscape", "a silhouette of a person"],
               ["an empty place with nobody", "a photo with no people", "a deserted landscape", "an empty street", "a building with nobody around"]),
    "path": (["a winding path leading into the distance", "a road leading to the horizon", "a river winding through a landscape", "railway tracks going into the distance", "a wooden pier leading to the sea"],
             ["a photo of trees", "a photo of the sky", "a photo of a mountain", "a photo of the sea", "a photo of a field", "a photo of a building"]),
    "reflection": (["a reflection in the water", "a mirror reflection in a calm lake", "a reflection in a puddle on the street", "city lights reflected in the water"],
                   ["a photo of a field", "a photo of a street", "a photo of a building", "a photo of mountains", "a photo of trees", "a photo of waves in the sea"]),
    "indoors": (["a photo taken indoors", "a photo taken inside a room", "a person indoors in front of a wall", "an object on a table indoors",
                 "a photo taken in a restaurant or a kitchen", "a studio photo with a plain backdrop"],
                ["a photo taken outdoors", "a photo taken outside in nature", "a person outdoors in a park", "an object outdoors on the grass",
                 "a photo taken outside on a street", "a photo taken under the open sky", "a car parked outside"]),
}


def encode(session, tokenizer, texts):
    ids = np.full((len(texts), 77), 49407, np.int64)
    mask = np.zeros((len(texts), 77), np.int64)
    for row, text in enumerate(texts):
        tokens = tokenizer.encode(text).ids[:77]
        ids[row, : len(tokens)] = tokens
        mask[row, : len(tokens)] = 1
    blank = np.zeros((1, 3, 224, 224), np.float32)
    vectors = session.run(["text_embeds"], {"input_ids": ids, "attention_mask": mask, "pixel_values": blank})[0]
    return vectors / np.linalg.norm(vectors, axis=1, keepdims=True)


def main():
    model, tokenizer_path, out = sys.argv[1:4]
    options = ort.SessionOptions()
    options.log_severity_level = 3
    session = ort.InferenceSession(model, options, providers=["CPUExecutionProvider"])
    tokenizer = Tokenizer.from_file(tokenizer_path).compile()
    result = {}
    concepts = {f"{sign}{name}": pair[i] for name, pair in CONCEPTS.items() for i, sign in enumerate(("", "-"))}
    for group, classes in (("scene", SCENES), ("light", LIGHTS), ("concept", concepts)):
        result[f"{group}_names"] = np.array([name for name, prompts in classes.items() for _ in prompts])
        result[f"{group}_x"] = np.concatenate([encode(session, tokenizer, prompts) for prompts in classes.values()])
    np.savez(out, **result)
    print({k: v.shape for k, v in result.items()})


if __name__ == "__main__":
    main()
