import json
import sys
import tempfile
import unittest
from pathlib import Path
from PIL import Image
from reportlab.pdfgen import canvas

SIDECAR_ROOT = Path(__file__).resolve().parents[1]
if str(SIDECAR_ROOT) not in sys.path:
    sys.path.insert(0, str(SIDECAR_ROOT))

from app.mineru_adapter import (  # noqa: E402
    RealMinerUAdapter,
    classify_mineru_error,
    is_mineru_installed,
    normalize_bbox,
    parse_mineru_outputs,
)
from app.schemas import ParseConfig  # noqa: E402


class TestRealMinerUAdapter(unittest.TestCase):
    def test_build_command_mineru4_tiers_and_backends(self) -> None:
        adapter = RealMinerUAdapter(mineru_kit_bin="mineru-kit")
        pdf = Path("paper.pdf")
        out = Path("out_dir")

        # Flash + CPU + disable images
        cfg_flash = ParseConfig(
            tier="flash",
            backend="cpu",
            extractImages=False,
            modelDir="D:/models",
        )
        cmd, env = adapter.build_command(pdf, out, cfg_flash)
        self.assertEqual(cmd[:2], ["mineru-kit", "parse"])
        self.assertEqual(cmd[cmd.index("--tier") + 1], "flash")
        self.assertEqual(cmd[cmd.index("-f") + 1], "zip")
        self.assertEqual(cmd[cmd.index("--ocr-mode") + 1], "txt")
        self.assertIn("--disable-image-analysis", cmd)
        self.assertEqual(env["MINERU_ONNX_DEVICE"], "cpu")
        self.assertEqual(env["MINERU_MODELS_DIR"], "D:/models")

        # Remote custom self-hosted URL
        cfg_remote = ParseConfig(
            tier="standard",
            backend="remote_http",
            remoteBaseUrl="http://192.168.1.10:8000",
            remoteApiKey="sk-secret",
        )
        cmd_rem, _ = adapter.build_command(pdf, out, cfg_remote)
        self.assertEqual(cmd_rem[cmd_rem.index("--remote-url") + 1], "http://192.168.1.10:8000")
        self.assertEqual(cmd_rem[cmd_rem.index("--api-key") + 1], "sk-secret")
        self.assertIn("-p", cmd_rem)

        # Image files (.png) must NOT pass -p page range (MinerU 4.5 rejects -p on images)
        png = Path("crop_p20.png")
        cmd_png, _ = adapter.build_command(png, out, cfg_flash)
        self.assertNotIn("-p", cmd_png)
        self.assertEqual(cmd_png[cmd_png.index("--ocr-mode") + 1], "auto")

    def test_normalize_bbox_modes(self) -> None:
        b_px = normalize_bbox([59.5, 84.2, 535.5, 421.0], 595.0, 842.0, "pixel")
        self.assertAlmostEqual(b_px[0], 0.1, places=3)
        self.assertAlmostEqual(b_px[1], 0.1, places=3)
        self.assertAlmostEqual(b_px[2], 0.9, places=3)
        self.assertAlmostEqual(b_px[3], 0.5, places=3)

        b_1000 = normalize_bbox([70, 150, 930, 850], 595.0, 842.0, "norm1000")
        self.assertEqual(b_1000, (0.07, 0.15, 0.93, 0.85))

        b_norm = normalize_bbox([0.1, 0.2, 0.8, 0.9])
        self.assertEqual(b_norm, (0.1, 0.2, 0.8, 0.9))

        b_clamp = normalize_bbox([-20, -10, 1200, 1200], 595.0, 842.0, "pixel")
        self.assertEqual(b_clamp, (0.0, 0.0, 1.0, 1.0))

    def test_parse_mineru_outputs_content_list_and_structured(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            pdf_path = root / "transformer.pdf"
            Image.new("RGB", (595, 842), "white").save(pdf_path)

            # 1) Cloud API v4 content_list.json format
            out_dir = root / "out_v4"
            nested = out_dir / "transformer" / "auto"
            img_dir = nested / "images"
            img_dir.mkdir(parents=True, exist_ok=True)
            Image.new("RGB", (120, 80), "blue").save(img_dir / "fig1.jpg")

            middle = {
                "pdf_info": [
                    {"page_idx": 0, "page_size": [595.0, 842.0], "para_blocks": []}
                ]
            }
            (nested / "transformer_middle.json").write_text(
                json.dumps(middle), encoding="utf-8"
            )

            content_list = [
                {
                    "type": "text",
                    "text": "Attention Is All You Need",
                    "text_level": 1,
                    "bbox": [70, 50, 930, 120],
                    "page_idx": 0,
                },
                {
                    "type": "equation",
                    "text": r"$$\text{Attention}(Q,K,V)=\text{softmax}(\frac{QK^T}{\sqrt{d_k}})V$$",
                    "bbox": [100, 300, 900, 390],
                    "page_idx": 0,
                },
                {
                    "type": "table",
                    "table_caption": ["Table 1"],
                    "table_body": "<table><tr><th>Layer</th></tr><tr><td>Self-Attn</td></tr></table>",
                    "bbox": [70, 420, 930, 600],
                    "page_idx": 0,
                },
                {
                    "type": "image",
                    "img_path": "images/fig1.jpg",
                    "image_caption": ["Figure 1"],
                    "bbox": [120, 640, 880, 880],
                    "page_idx": 0,
                },
            ]
            (nested / "transformer_content_list.json").write_text(
                json.dumps(content_list), encoding="utf-8"
            )

            doc = parse_mineru_outputs(
                task_id="t_real_1",
                file_path=pdf_path,
                output_dir=out_dir,
                config=ParseConfig(tier="standard"),
            )
            self.assertEqual([b.type for b in doc.blocks], ["title", "formula", "table", "figure"])
            self.assertEqual(doc.blocks[0].bbox, (0.07, 0.05, 0.93, 0.12))
            self.assertEqual(doc.blocks[3].image_url, "/api/tasks/t_real_1/assets/images/fig1.jpg")
            self.assertTrue((out_dir / "images" / "fig1.jpg").is_file())

            # 2) MinerU 4.5.8 structured_content.json format with image_source & captions
            out_v45 = root / "out_v45"
            v45_imgs = out_v45 / "images"
            v45_imgs.mkdir(parents=True, exist_ok=True)
            Image.new("RGB", (80, 60), "red").save(v45_imgs / "page_0_image_1.webp", format="WEBP")
            sc_payload = {
                "pages": [
                    {
                        "page_idx": 0,
                        "blocks": [
                            {
                                "type": "chart",
                                "bbox": [0.15, 0.10, 0.85, 0.40],
                                "content": "",
                                "captions": ["图1：走势图"],
                                "image_source": "images/page_0_image_1.webp",
                            }
                        ],
                    }
                ]
            }
            (out_v45 / "structured_content.json").write_text(
                json.dumps(sc_payload, ensure_ascii=False), encoding="utf-8"
            )
            doc45 = parse_mineru_outputs(
                task_id="t_v45",
                file_path=pdf_path,
                output_dir=out_v45,
                config=ParseConfig(tier="standard"),
            )
            self.assertEqual(len(doc45.blocks), 1)
            self.assertEqual(doc45.blocks[0].type, "figure")
            self.assertEqual(
                doc45.blocks[0].image_url,
                "/api/tasks/t_v45/assets/images/page_0_image_1.webp",
            )
            self.assertIn("images/page_0_image_1.webp", doc45.blocks[0].content)

    def test_real_local_mineru4_flash_parse(self) -> None:
        if not is_mineru_installed():
            self.skipTest("mineru not installed")
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            pdf_path = root / "live_flash.pdf"
            c = canvas.Canvas(str(pdf_path))
            c.setFont("Helvetica-Bold", 18)
            c.drawString(72, 750, "MinerU Studio Live Local Test")
            c.setFont("Helvetica", 12)
            c.drawString(72, 710, "Local MinerU 4.5.8 parsed this PDF successfully.")
            c.save()

            adapter = RealMinerUAdapter()
            events: list[tuple[str, int, str]] = []
            doc = adapter.parse(
                task_id="t_live_flash",
                file_path=pdf_path,
                config=ParseConfig(tier="flash", backend="auto"),
                output_dir=root / "out",
                on_progress=lambda st, p, msg: events.append((st, p, msg)),
            )
            self.assertEqual(doc.page_count, 1)
            self.assertGreaterEqual(len(doc.blocks), 2)
            self.assertIn("MinerU Studio Live Local Test", doc.full_markdown)
            for b in doc.blocks:
                x1, y1, x2, y2 = b.bbox
                self.assertTrue(0.0 <= x1 < x2 <= 1.0)
                self.assertTrue(0.0 <= y1 < y2 <= 1.0)

    def test_error_classification(self) -> None:
        e_oom = classify_mineru_error("torch.cuda.OutOfMemoryError: CUDA out of memory", 1)
        self.assertEqual(e_oom.code, "OOM")
        e_model = classify_mineru_error("mineru-kit models download required", 1)
        self.assertEqual(e_model.code, "MODEL_MISSING")
        e_remote = classify_mineru_error("401 Unauthorized API key", 1)
        self.assertEqual(e_remote.code, "REMOTE_ERROR")


if __name__ == "__main__":
    unittest.main()
