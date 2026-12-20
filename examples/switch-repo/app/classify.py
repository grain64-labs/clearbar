"""Labels incoming product reviews as positive or negative (a sample app for the Clearbar Action)."""
import os
from openai import OpenAI

MODEL = "openai/gpt-6.1-sol"
client = OpenAI(base_url="https://openrouter.ai/api/v1", api_key=os.environ["OPENROUTER_API_KEY"])
PROMPT = open(os.path.join(os.path.dirname(__file__), "..", "evals", "prompt.txt")).read()


def label(review: str) -> str:
    reply = client.chat.completions.create(model=MODEL, messages=[{"role": "system", "content": PROMPT}, {"role": "user", "content": review}], temperature=0)
    return reply.choices[0].message.content.strip()
