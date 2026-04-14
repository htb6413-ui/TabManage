#!/usr/bin/env python3
from PIL import Image, ImageDraw, ImageFont
import os

def create_icon(size, color="#0078D4"):
    img = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    
    padding = size // 8
    corner_radius = size // 8
    
    # Draw rounded rectangle background
    draw.rounded_rectangle(
        [padding, padding, size - padding, size - padding],
        radius=corner_radius,
        fill=color
    )
    
    # Draw tab symbol
    tab_width = (size - 2 * padding) * 0.7
    tab_height = (size - 2 * padding) * 0.15
    tab_x = (size - tab_width) / 2
    tab_y = padding + (size - 2 * padding) * 0.2
    
    draw.rounded_rectangle(
        [tab_x, tab_y, tab_x + tab_width, tab_y + tab_height],
        radius=corner_radius // 2,
        fill="white"
    )
    
    # Draw folder shape
    folder_x = (size - tab_width) / 2
    folder_y = tab_y + tab_height + (size - 2 * padding) * 0.1
    folder_width = tab_width
    folder_height = (size - 2 * padding) * 0.4
    
    # Folder flap
    flap_height = folder_height * 0.3
    draw.polygon([
        (folder_x, folder_y),
        (folder_x + folder_width * 0.3, folder_y),
        (folder_x + folder_width * 0.35, folder_y - flap_height * 0.5),
        (folder_x, folder_y - flap_height * 0.5)
    ], fill="white")
    
    # Folder body
    draw.rounded_rectangle(
        [folder_x, folder_y, folder_x + folder_width, folder_y + folder_height],
        radius=corner_radius // 2,
        fill="white"
    )
    
    return img

# Create icons
icon_sizes = [16, 48, 128]
icons_dir = "icons"

if not os.path.exists(icons_dir):
    os.makedirs(icons_dir)

for size in icon_sizes:
    icon = create_icon(size)
    icon.save(f"{icons_dir}/icon{size}.png")
    print(f"Created icon{size}.png")

print("Icons generated successfully!")
