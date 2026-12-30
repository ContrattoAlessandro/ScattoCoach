# Modelli usati da ScattoCoach

I file di questa cartella girano sul telefono: nessuna foto viene inviata per calcolare voto, consigli e correzioni.

| File | Origine | Licenza | Modifiche |
|---|---|---|---|
| `judge.onnx`, `positions.bin` | Charm (Behrad, Tuytelaars, Wagemans, CVPR 2025), variante PARA su DINOv2-small: [github.com/FBehrad/Charm](https://github.com/FBehrad/Charm). Esportazione ONNX: [huggingface.co/Miosp/charm-onnx](https://huggingface.co/Miosp/charm-onnx) | Apache-2.0 | Pesi compressi a 4 bit e 16 bit; aggiunte le uscite con le caratteristiche interne e l'attenzione; tabella delle posizioni a 16 bit |
| `depth.onnx` | Depth Anything V2 Small: [huggingface.co/depth-anything/Depth-Anything-V2-Small](https://huggingface.co/depth-anything/Depth-Anything-V2-Small). Esportazione ONNX: [huggingface.co/onnx-community/depth-anything-v2-small](https://huggingface.co/onnx-community/depth-anything-v2-small) | Apache-2.0 | Nessuna (versione `model_q4f16`) |
| `scene.onnx` | TinyCLIP ViT-8M/16: [github.com/wkcn/TinyCLIP](https://github.com/wkcn/TinyCLIP). Esportazione ONNX: [huggingface.co/onnx-community/TinyCLIP-ViT-8M-16-Text-3M-YFCC15M-ONNX](https://huggingface.co/onnx-community/TinyCLIP-ViT-8M-16-Text-3M-YFCC15M-ONNX) | MIT, Copyright (c) Microsoft Corporation | Tenuta solo la parte che legge le immagini, compressa |
| `faces.onnx` | YuNet: [github.com/opencv/opencv_zoo](https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet). File: [huggingface.co/pollen-robotics/face_detection_yunet_2026may](https://huggingface.co/pollen-robotics/face_detection_yunet_2026may) | MIT, Copyright (c) 2020 Shiqi Yu <shiqi.yu@gmail.com> | Nessuna |

Il testo completo della licenza Apache 2.0 è in `LICENSE-Apache-2.0.txt`. Le licenze MIT recitano:

> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## Dati usati in sviluppo

La pagella (`src/ai/data/scene.json`) nasce dai giudizi umani di [AADB](https://huggingface.co/datasets/Iceclear/AADB). La scala del voto (`src/ai/data/judge.json`) è tarata su 1.684 foto di AADB e di [TAD66K](https://huggingface.co/datasets/Shuai1995/TAD66K_for_Image_Aesthetics_Assessment). Nessuna foto di questi archivi è inclusa. Sono raccolte nate per la ricerca, come PARA su cui è addestrato il giudice: prima di vendere l'app vanno riverificate le condizioni d'uso.
