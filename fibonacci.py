import functools

@functools.cache
def fibonacci(n: int) -> int:
    """Calculate fibonacci(n) using memoization."""
    if n < 2:
        return n
    return fibonacci(n - 1) + fibonacci(n - 2)

if __name__ == "__main__":
    print("First 10 Fibonacci numbers:")
    for i in range(10):
        print(f"  fibonacci({i}) = {fibonacci(i)}")
