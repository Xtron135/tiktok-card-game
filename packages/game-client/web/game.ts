import { mount } from 'svelte';
import Game from './Game.svelte';
import './style.css';

mount(Game, { target: document.getElementById('app')! });
