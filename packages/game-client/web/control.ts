import { mount } from 'svelte';
import Control from './control/Control.svelte';
import './style.css';
import './control/control.css';

mount(Control, { target: document.getElementById('app')! });
