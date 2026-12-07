/** Both as served on 2026-12-07, cut to the part that is read. */
export const PRESETS_PAGE = `## image\\_size

Output image dimensions. You can pass a preset string, or a custom \`{width, height}\` object.

| Preset | Dimensions |
| - | - |
| \`square_hd\` | 1024x1024 |
| \`square\` | 512x512 |
| \`portrait_4_3\` | 768x1024 |
| \`portrait_16_9\` | 576x1024 |
| \`landscape_4_3\` | 1024x768 |
| \`landscape_16_9\` | 1024x576 |
`
export const METHOD_PAGE = `### Common patterns

**Per megapixel**

Scale the charge with output resolution. Higher resolutions cost proportionally more:

\`\`\`python theme={null}
resolution_factor = math.ceil(
    (image_size.width * image_size.height) / (1024 * 1024)
)
response.headers["x-fal-billable-units"] = str(
    resolution_factor * input.num_images
)
\`\`\`
`
