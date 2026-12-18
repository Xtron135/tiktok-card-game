import { mount } from 'svelte';
import Studio from './studio/Studio.svelte';
import './style.css';
import './control/control.css';

mount(Studio, { target: document.getElementById('app')! });
