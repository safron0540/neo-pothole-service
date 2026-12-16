"""Тестовые фото: настоящие JPEG и PNG нужного размера, сделанные Pillow."""

import io

from PIL import Image


def image_bytes(
    width: int = 1280, height: int = 720, fmt: str = "JPEG", shade: int = 90, blank: bool = False
) -> bytes:
    buffer = io.BytesIO()
    image = Image.new("RGB", (width, height), (shade, shade, shade))
    if not blank:
        image.paste((50, 40, 30), (width // 3, height // 3, 2 * width // 3, 2 * height // 3))
    image.save(buffer, format=fmt)
    return buffer.getvalue()
