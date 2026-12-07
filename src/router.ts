import { createRouter, createWebHistory } from 'vue-router'
import Overview from './pages/Overview.vue'
import Records from './pages/Records.vue'
import Workbench from './pages/Workbench.vue'
import Handoff from './pages/Handoff.vue'
import BeltDesk from './pages/BeltDesk.vue'
import { routes } from './core/workspace'

export default createRouter({
  history: createWebHistory(),
  routes: [
    { path: routes[0], component: Overview },
    { path: routes[1], component: Records },
    { path: routes[2], component: Workbench },
    { path: routes[3], component: Handoff },
    { path: '/belt-desk', component: BeltDesk },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
})
