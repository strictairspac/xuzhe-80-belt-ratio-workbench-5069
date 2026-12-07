// 仅用于 node 跑 TS 测试：把无扩展名的相对导入补成 .ts
import { existsSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'

export async function resolve(specifier, context, nextResolve) {
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && !/\.[a-z]+$/i.test(specifier)) {
    const base = context.parentURL ? fileURLToPath(new URL(specifier, context.parentURL)) : specifier
    for (const candidate of [base + '.ts', base + '/index.ts']) {
      if (existsSync(candidate)) return nextResolve(pathToFileURL(candidate).href, context)
    }
  }
  return nextResolve(specifier, context)
}
