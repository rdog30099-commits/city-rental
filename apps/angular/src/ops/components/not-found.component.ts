import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';

@Component({ standalone: true, imports: [RouterLink], template: `<main><h1>Не найдено</h1><a routerLink="/ops/requests">К очереди</a></main>` })
export class NotFoundComponent {}
