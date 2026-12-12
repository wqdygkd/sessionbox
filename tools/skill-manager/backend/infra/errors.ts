// 技能管理器的统一错误类型。
//
// 只保留一个类：此前 executor / project-lock / sources / archive / adopt / delete 各有一个
// 形状相同的 `{code}` 错误类，读代码时要先分辨「这是哪一层抛的」才能判断含义。
// code 仍然有用（日志、测试、内部区分），但它不会上行到渲染层——
// `ipc-error.ts` 统一把它折叠成可读文案（见 docs/skill-manager.md 的说明）。
export class InstallTransactionError extends Error {
  code: string

  constructor(code: string, message: string) {
    super(message)
    this.name = 'InstallTransactionError'
    this.code = code
  }
}
