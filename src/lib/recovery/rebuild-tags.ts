import { readTags } from '@/lib/tags';
import type { TagReader } from './rebuild';

/** The one place the tag reader is chosen (src/lib/tags, merged from wip/audio-tags). */
export const defaultTagReader: TagReader = (file, name) => readTags(file, name);
