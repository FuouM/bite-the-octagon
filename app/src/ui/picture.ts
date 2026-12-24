// ?view=picture: the studio shows only its picture and always follows Probable Audio Editor, which embeds this page.
// The panes stay in the page and are hidden, so scene reloads work as in the studio.
import './styles/picture.css';

export const PICTURE = new URLSearchParams(location.search).get('view') === 'picture';
if (PICTURE) document.body.classList.add('picture-view');
