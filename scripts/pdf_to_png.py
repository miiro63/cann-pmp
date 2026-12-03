#!/usr/bin/env python3
"""把 PDF 转成一张竖向长图（PNG）。

周报长图与 Excel 内嵌图表都走这里：
- 周报长图：weasyprint 先用「一张很高的页面」排版，pdfium 渲染后按内容裁掉四周空白；
- Excel 图表：把板块内容单独排成一页，同一套流程裁成一张小图。
多页时逐页裁白边后竖向拼接，避免把 weasyprint 的分页留白也带进图片。

用法：python3 scripts/pdf_to_png.py <in.pdf> <out.png> [scale] [padding]
"""
import sys

import pypdfium2 as pdfium
from PIL import Image, ImageChops


def content_box(img):
    """页面里非纯白区域的包围盒；整页空白时返回 None。"""
    white = Image.new('RGB', img.size, (255, 255, 255))
    return ImageChops.difference(img.convert('RGB'), white).getbbox()


def main():
    if len(sys.argv) < 3:
        raise SystemExit('usage: pdf_to_png.py <in.pdf> <out.png> [scale] [padding]')
    pdf_path, out_path = sys.argv[1], sys.argv[2]
    scale = float(sys.argv[3]) if len(sys.argv) > 3 else 2.0
    pad = int(sys.argv[4]) if len(sys.argv) > 4 else 10

    doc = pdfium.PdfDocument(pdf_path)
    parts = []
    for index in range(len(doc)):
        img = doc[index].render(scale=scale).to_pil().convert('RGB')
        box = content_box(img)
        if not box:
            continue
        left = max(0, box[0] - pad)
        top = max(0, box[1] - pad)
        right = min(img.width, box[2] + pad)
        bottom = min(img.height, box[3] + pad)
        parts.append(img.crop((left, top, right, bottom)))

    if not parts:
        raise SystemExit('pdf 页面为空，无法生成图片')

    width = max(p.width for p in parts)
    height = sum(p.height for p in parts)
    canvas = Image.new('RGB', (width, height), (255, 255, 255))
    y = 0
    for part in parts:
        canvas.paste(part, (0, y))
        y += part.height
    canvas.save(out_path, 'PNG')


if __name__ == '__main__':
    main()
