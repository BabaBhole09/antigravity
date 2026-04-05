const exprEl = document.querySelector('#expr')
const resultEl = document.querySelector('#result')
const keypad = document.querySelector('#keypad')

let expression = ''
let justEvaluated = false

const BUTTONS = [
  { label: 'AC', kind: 'clear', action: 'clear' },
  { label: '⌫', kind: 'fn', action: 'backspace' },
  { label: '(', kind: 'fn', value: '(' },
  { label: ')', kind: 'fn', value: ')' },
  { label: 'sin', kind: 'fn', value: 'sin(' },
  { label: 'cos', kind: 'fn', value: 'cos(' },
  { label: 'tan', kind: 'fn', value: 'tan(' },
  { label: '÷', kind: 'op', value: '/' },
  { label: '7', kind: 'num', value: '7' },
  { label: '8', kind: 'num', value: '8' },
  { label: '9', kind: 'num', value: '9' },
  { label: '×', kind: 'op', value: '*' },
  { label: '4', kind: 'num', value: '4' },
  { label: '5', kind: 'num', value: '5' },
  { label: '6', kind: 'num', value: '6' },
  { label: '-', kind: 'op', value: '-' },
  { label: '1', kind: 'num', value: '1' },
  { label: '2', kind: 'num', value: '2' },
  { label: '3', kind: 'num', value: '3' },
  { label: '+', kind: 'op', value: '+' },
  { label: '0', kind: 'num btn-zero', value: '0' },
  { label: '.', kind: 'num', value: '.' },
  { label: '^', kind: 'op', value: '^' },
  { label: '=', kind: 'eq', action: 'evaluate' },
  { label: 'π', kind: 'fn', value: 'pi' },
  { label: 'e', kind: 'fn', value: 'e' },
  { label: 'ln', kind: 'fn', value: 'ln(' },
  { label: 'log', kind: 'fn', value: 'log(' },
  { label: '√', kind: 'fn', value: 'sqrt(' },
  { label: 'abs', kind: 'fn', value: 'abs(' },
]

function formatResult(value) {
  if (!Number.isFinite(value)) {
    return 'Error'
  }
  const rounded = Math.round((value + Number.EPSILON) * 1e12) / 1e12
  return `${rounded}`
}

function sanitizeAndEvaluate(rawExpr) {
  const normalized = rawExpr.replaceAll('×', '*').replaceAll('÷', '/').replaceAll('π', 'pi').replace(/\s+/g, '')
  if (!normalized) {
    return 0
  }

  const allowed = /^[0-9+\-*/().,^a-z]+$/i
  if (!allowed.test(normalized)) {
    throw new Error('Invalid characters')
  }

  const functions = new Map([
    ['sin', Math.sin],
    ['cos', Math.cos],
    ['tan', Math.tan],
    ['asin', Math.asin],
    ['acos', Math.acos],
    ['atan', Math.atan],
    ['sqrt', Math.sqrt],
    ['abs', Math.abs],
    ['ln', Math.log],
    ['log', Math.log10],
  ])

  const constants = new Map([
    ['pi', Math.PI],
    ['e', Math.E],
  ])

  const precedence = new Map([
    ['+', 1],
    ['-', 1],
    ['*', 2],
    ['/', 2],
    ['^', 3],
    ['u-', 4],
  ])

  const rightAssociative = new Set(['^', 'u-'])
  const isOperator = token => precedence.has(token)

  const tokens = []
  const tokenRegex = /([0-9]+(?:\.[0-9]+)?|[a-z]+|[()+\-*/^,])/gi
  let match
  while ((match = tokenRegex.exec(normalized)) !== null) {
    tokens.push(match[1])
  }

  if (tokens.join('') !== normalized) {
    throw new Error('Invalid token sequence')
  }

  const output = []
  const operators = []
  let prevToken = null

  for (const rawToken of tokens) {
    const token = rawToken.toLowerCase()

    if (/^[0-9]/.test(token)) {
      output.push(Number(token))
      prevToken = 'number'
      continue
    }

    if (constants.has(token)) {
      output.push(constants.get(token))
      prevToken = 'number'
      continue
    }

    if (functions.has(token)) {
      operators.push(token)
      prevToken = 'function'
      continue
    }

    if (token === '(') {
      operators.push(token)
      prevToken = '('
      continue
    }

    if (token === ')') {
      while (operators.length > 0 && operators[operators.length - 1] !== '(') {
        output.push(operators.pop())
      }
      if (operators.length === 0) {
        throw new Error('Mismatched parentheses')
      }
      operators.pop()
      if (operators.length > 0 && functions.has(operators[operators.length - 1])) {
        output.push(operators.pop())
      }
      prevToken = 'number'
      continue
    }

    if (token === ',') {
      continue
    }

    if (isOperator(token)) {
      const op = token === '-' && (prevToken === null || prevToken === '(' || prevToken === 'operator') ? 'u-' : token
      while (operators.length > 0) {
        const top = operators[operators.length - 1]
        if (!isOperator(top)) {
          break
        }
        const currentPrec = precedence.get(op)
        const topPrec = precedence.get(top)
        const shouldPop = rightAssociative.has(op) ? currentPrec < topPrec : currentPrec <= topPrec
        if (!shouldPop) {
          break
        }
        output.push(operators.pop())
      }
      operators.push(op)
      prevToken = 'operator'
      continue
    }

    throw new Error(`Unsupported token: ${token}`)
  }

  while (operators.length > 0) {
    const op = operators.pop()
    if (op === '(' || op === ')') {
      throw new Error('Mismatched parentheses')
    }
    output.push(op)
  }

  const stack = []
  for (const item of output) {
    if (typeof item === 'number') {
      stack.push(item)
      continue
    }

    if (functions.has(item)) {
      const arg = stack.pop()
      if (arg === undefined) {
        throw new Error('Invalid function argument')
      }
      stack.push(functions.get(item)(arg))
      continue
    }

    if (item === 'u-') {
      const arg = stack.pop()
      if (arg === undefined) {
        throw new Error('Invalid unary operation')
      }
      stack.push(-arg)
      continue
    }

    const b = stack.pop()
    const a = stack.pop()
    if (a === undefined || b === undefined) {
      throw new Error('Invalid expression')
    }

    switch (item) {
      case '+':
        stack.push(a + b)
        break
      case '-':
        stack.push(a - b)
        break
      case '*':
        stack.push(a * b)
        break
      case '/':
        stack.push(a / b)
        break
      case '^':
        stack.push(a ** b)
        break
      default:
        throw new Error('Unknown operator')
    }
  }

  if (stack.length !== 1 || !Number.isFinite(stack[0])) {
    throw new Error('Invalid result')
  }

  return stack[0]
}

function updateDisplay(nextResult = null, isError = false) {
  exprEl.textContent = expression || ' '
  if (nextResult === null) {
    resultEl.textContent = expression ? formatResult(sanitizeAndEvaluate(expression)) : '0'
    resultEl.classList.remove('error')
    return
  }
  resultEl.textContent = nextResult
  resultEl.classList.toggle('error', isError)
}

function safePreview() {
  if (!expression) {
    updateDisplay('0', false)
    return
  }
  try {
    updateDisplay(formatResult(sanitizeAndEvaluate(expression)), false)
  } catch {
    updateDisplay('...', false)
  }
}

function appendValue(value) {
  if (justEvaluated && /[0-9.(]/.test(value)) {
    expression = ''
  }
  expression += value
  justEvaluated = false
  safePreview()
}

function evaluateExpression() {
  if (!expression) {
    return
  }
  try {
    const result = formatResult(sanitizeAndEvaluate(expression))
    updateDisplay(result, false)
    expression = result
    justEvaluated = true
  } catch {
    updateDisplay('Error', true)
    justEvaluated = true
  }
}

function handleAction(action) {
  switch (action) {
    case 'clear':
      expression = ''
      justEvaluated = false
      updateDisplay('0', false)
      break
    case 'backspace':
      expression = expression.slice(0, -1)
      justEvaluated = false
      safePreview()
      break
    case 'evaluate':
      evaluateExpression()
      break
    default:
      break
  }
}

function buildKeypad() {
  for (const button of BUTTONS) {
    const element = document.createElement('button')
    element.textContent = button.label
    element.className = `btn-${button.kind}`
    if (button.kind.includes('btn-zero')) {
      element.classList.add('btn-zero')
    }
    if (button.action) {
      element.addEventListener('click', () => handleAction(button.action))
    } else {
      element.addEventListener('click', () => appendValue(button.value))
    }
    keypad.appendChild(element)
  }
}

document.addEventListener('keydown', event => {
  const { key } = event
  if (/^[0-9]$/.test(key)) {
    appendValue(key)
    return
  }
  if (['+', '-', '*', '/', '.', '(', ')', '^'].includes(key)) {
    appendValue(key)
    return
  }
  if (key === 'Enter' || key === '=') {
    event.preventDefault()
    evaluateExpression()
    return
  }
  if (key === 'Backspace') {
    handleAction('backspace')
    return
  }
  if (key === 'Escape') {
    handleAction('clear')
  }
})

buildKeypad()
updateDisplay('0', false)
