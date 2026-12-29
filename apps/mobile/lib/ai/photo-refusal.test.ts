import { describe, expect, it } from 'vitest'
import { photoRefusal } from './photo-refusal'

const MODEL = 'a-vision-model'

describe('a service that refuses a photo', () => {
  // The first ones are in the words of real services. The others are made up in the same manner: no service documents them.
  it.each([
    [404, 'No endpoints found that support image input', 'no_images'],
    [400, '`messages[0].content` must be a string', 'no_images'],
    [400, 'messages.0.content: should be a string', 'no_images'],
    [400, `${MODEL} is not a multimodal model`, 'no_images'],
    [400, 'At most 0 image(s) may be provided in one request.', 'no_images'],
    [422, "Unsupported content type 'image_url'", 'no_images'],
    [500, 'this model is missing data required for image input', 'no_images'],
    [400, 'This model only supports text input, images are not accepted', 'no_images'],
    [400, 'At most 1 image(s) may be provided in one request.', 'too_many_images'],
    [400, 'Too many images provided. This model supports up to 5 images', 'too_many_images'],
    [400, 'This model does not support more than 5 images', 'too_many_images'],
    [400, 'Only supports up to 3 images, and 4 images were sent', 'too_many_images'],
    [400, 'Unsupported request: a maximum of 5 images is allowed', 'too_many_images'],
    [413, 'Too many images in this request', 'too_many_images'],
    [400, 'The number of images is over the limit of this model', 'too_many_images'],
    [400, 'The maximum image size is 20 MB', 'too_large'],
    [400, 'This is not a vision model', 'no_images'],
    [400, 'messages.0.content.0.image.source.base64: image exceeds 5 MB maximum', 'too_large'],
    [400, 'image dimensions exceed max allowed size: 8000 pixels', 'too_large'],
    [413, 'Request Entity Too Large', 'too_large'],
  ])('%i %s', (status, words, code) => {
    expect(photoRefusal(status, JSON.stringify({ error: { message: words } }), MODEL)).toBe(code)
  })

  it.each([
    [400, 'max_tokens is too large'],
    [404, `The model ${MODEL} does not exist or you do not have access to it`],
    [401, 'You cannot use image input with this key'],
    [429, 'Too many images in this minute'],
    [503, 'The image service is not available'],
    [400, 'Could not process image'],
    [400, 'This model requires provisioned throughput and is not available'],
    [404, 'The model does not exist or you do not have access to it. Provisioning is not available'],
    [400, 'messages.0.content.0.image.source.base64.data: invalid base64 data'],
    [400, ''],
  ])('%i "%s" is no such refusal', (status, words) => {
    expect(photoRefusal(status, words, MODEL)).toBeNull()
  })
})
