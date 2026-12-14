# Models

`isnet-general-use-w8.onnx.part1…part3` – one model split into 3 parts (each under GitHub's 25 MB web-upload limit; the browser joins them). ISNet (DIS, "Highly Accurate Dichotomous Image Segmentation", Qin et al. 2022),
general-use weights, licence **Apache-2.0** (https://github.com/xuebinqin/DIS).
Converted by FileFlux: the 3 side outputs were dropped and convolution weights are stored as per-channel int8
(computed in fp32 at run time). Mask agreement with the original fp32 model: IoU ≥ 0.989, mean abs. difference ≤ 0.0065.
Size 47 MB in total (original 179 MB). Copied to `public/vendor/bg/` at build time.
Join them yourself with `cat isnet-general-use-w8.onnx.part* > isnet-general-use-w8.onnx` (macOS/Linux) or `copy /b part1+part2+part3 model.onnx` (Windows).
