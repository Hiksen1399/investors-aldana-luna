import { Component, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { AssistantSettings } from './assistant-settings/assistant-settings';

@Component({selector:'app-settings-page',imports:[AssistantSettings],templateUrl:'./settings-page.html',styleUrl:'./settings-page.scss'})
export class SettingsPage{
  readonly auth=inject(AuthService);
  /** Sección visible; `?seccion=asistente` abre directamente la del asistente (SPEC-002 RF-04b). */
  readonly section=signal<'perfil'|'asistente'>(inject(ActivatedRoute).snapshot.queryParamMap.get('seccion')==='asistente'?'asistente':'perfil');
}
