import { Pipe, type PipeTransform } from '@angular/core';
import { marked } from 'marked';

marked.setOptions({ gfm: true, breaks: true });

/**
 * Markdown → HTML para las respuestas del asistente.
 * Se usa con [innerHTML]: Angular sanea el resultado (elimina scripts y atributos peligrosos).
 */
@Pipe({ name: 'markdown' })
export class MarkdownPipe implements PipeTransform {
  transform(value: string | null | undefined): string {
    if (!value) return '';
    return marked.parse(value, { async: false }) as string;
  }
}
