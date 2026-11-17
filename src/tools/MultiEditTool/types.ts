import { z } from 'zod/v4'
import { lazySchema } from '../../utils/lazySchema.js'
import { semanticBoolean } from '../../utils/semanticBoolean.js'
import { hunkSchema } from '../FileEditTool/types.js'

const inputSchema = lazySchema(() =>
  z.strictObject({
    file_path: z.string().describe('The absolute path to the file to modify'),
    edits: z
      .array(
        z.strictObject({
          old_string: z.string().describe('The text to replace'),
          new_string: z
            .string()
            .describe(
              'The text to replace it with (must be different from old_string)',
            ),
          replace_all: semanticBoolean(z.boolean().default(false).optional())
            .describe('Replace all occurrences of old_string (default false)'),
        }),
      )
      .min(1)
      .describe(
        'Edits to apply, in order. Each edit sees the result of the previous ones.',
      ),
  }),
)
type InputSchema = ReturnType<typeof inputSchema>

export type MultiEditInput = z.output<InputSchema>
export type MultiEditEdit = MultiEditInput['edits'][number]

const outputSchema = lazySchema(() =>
  z.object({
    filePath: z.string().describe('The file path that was edited'),
    editsApplied: z.number().describe('How many edits were applied'),
    originalFile: z
      .string()
      .describe('The original file contents before editing'),
    structuredPatch: z
      .array(hunkSchema())
      .describe('Diff patch showing the changes'),
    userModified: z
      .boolean()
      .describe('Whether the user modified the proposed changes'),
  }),
)
type OutputSchema = ReturnType<typeof outputSchema>

export type MultiEditOutput = z.infer<OutputSchema>

export { inputSchema, outputSchema }
