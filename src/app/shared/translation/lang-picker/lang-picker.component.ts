import { Component, inject } from '@angular/core';
import { AppTranslationService } from '../app-translation.service';
import { Language } from './language';
import {ClickOutsideDirective} from '../../directives/click-outside';
import { LanguageBadgeComponent } from '../../components/language-badge/language-badge.component';
import { TranslatePipe } from '@ngx-translate/core';

@Component({
  selector: 'app-lang-picker',
  standalone: true,
  imports: [TranslatePipe, ClickOutsideDirective, LanguageBadgeComponent],
  templateUrl: './lang-picker.component.html',
  styleUrl: './lang-picker.component.scss'
})
export class LangPickerComponent {
  private translationService = inject(AppTranslationService);

  languages: Language[] = this.translationService.languages;
  currentLanguage = this.translationService.currentLanguage;
  expanded = false;

  clickedIcon() {
    this.expanded = !this.expanded;
  }

  close() {
    if (this.expanded) {
      this.expanded = false;
    }
  }

  changeLang(langCode: string) {
    this.translationService.switchLanguage(langCode);
    this.expanded = false;
  }
}
