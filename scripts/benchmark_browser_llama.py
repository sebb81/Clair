"""Replay a Clair browser benchmark with the installed llama.cpp CPU reference."""
import argparse
import asyncio
import json
import time
from pathlib import Path

from app import llamacpp
from scripts.benchmark_cpu import MODEL_REVISION, write_json


async def replay(source, log):
    results = []
    context, reserve = source['context'], source['max_tokens']
    if source['schema'] != 1 or context not in (2048, 3072, 4096, 8192) or not 1 <= reserve <= 512:
        raise ValueError('Configuration de rejeu incompatible.')
    keys = [(row['run'], row['phase']) for row in source['runs']]
    if keys != [(n, phase) for n in range(1, 4) for phase in ('froid', 'chaud')]:
        raise ValueError('Le rejeu doit contenir trois paires froid/chaud.')
    for iteration in range(1, 4):
        connection = llamacpp.Session(context=context, log_path=log)
        try:
            for row in source['runs'][2 * (iteration - 1):2 * iteration]:
                print(f"llama.cpp CPU · essai {iteration}/3 · {row['phase']}", flush=True)
                started = time.perf_counter()
                calls = []
                first = None
                for messages in row['messages']:
                    if not messages or any(
                        message['role'] not in ('user', 'system', 'assistant') or not isinstance(message['content'], str)
                        for message in messages
                    ):
                        raise ValueError('Messages de rejeu invalides.')
                    offset = (time.perf_counter() - started) * 1000
                    async for event in connection.stream(messages, reserve, None):
                        if event['type'] == 'llm_metrics':
                            call = event['metrics']
                            first = offset + call['first_token_ms'] if call['first_token_ms'] is not None else None
                            calls.append(call)
                if not calls:
                    raise ValueError('Rejeu sans appel au modèle.')
                elapsed = (time.perf_counter() - started) * 1000
                results.append({
                    'run': iteration, 'phase': row['phase'], 'context': context, 'max_tokens': reserve,
                    'calls': len(calls), 'total_ms': elapsed, 'first_token_ms': first,
                    'generation_ms': sum(call['generation_ms'] for call in calls),
                    'load_ms': sum(call['load_ms'] for call in calls),
                    'prompt_tokens': sum(call['prompt_tokens'] for call in calls),
                    'output_tokens': sum(call['output_tokens'] for call in calls),
                    'prefill_ms': sum(call['prompt_evaluation_ms'] for call in calls),
                    'decode_ms': sum(call['output_generation_ms'] for call in calls),
                })
        finally:
            await connection.close()
    return {'schema': 1, 'id': source['id'], 'runtime': llamacpp.RELEASE, 'model_revision': MODEL_REVISION,
            'quantization': 'GGUF Q4_K_M', 'runs': results}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    if not llamacpp.installed():
        parser.error('Installez la référence avec python -m scripts.benchmark_cpu --install-only.')
    if args.source.resolve() == args.output.resolve() or args.output.exists():
        parser.error('Indiquez un nouveau fichier de résultats.')
    log = args.output.with_suffix('.llama.log')
    if log.exists() or log.resolve() == args.source.resolve():
        parser.error('Un journal porte déjà ce nom.')
    source = json.loads(args.source.read_text(encoding='utf-8-sig'))
    write_json(args.output, asyncio.run(replay(source, log)))


if __name__ == '__main__':
    main()
