# Notices

## screenshot-to-design-system (APEL Primitive 1 sampler)

`scripts/apel/sample.mjs` is adapted from `scripts/sample_colors.py` in
WCF900905/screenshot-to-design-system, pinned at commit
`030e3007a82991113a04b9e0454824b4ad2ef9c7`
(https://github.com/WCF900905/screenshot-to-design-system).
The adaptation is an owned Node rewrite (PPM/P6 and PNG-subset decoding,
per-control per-channel median sampling); the upstream `curl|bash`
installer is not adopted.

MIT License

Copyright (c) 2026 wuchengfei

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## design-engineering (APEL Primitive 2 grader)

The grader pattern in `scripts/apel/grade.mjs` is adapted from
AgentsORG/design-engineering@a79af5c5161dfa36a5cf2ab6423528936bc76df3
(https://github.com/AgentsORG/design-engineering), as specified in
`docs/apel/design-primitives.md`. License: MIT, plus upstream Apache-2.0
notices in the upstream attribution files (retain both). Retain the
upstream copyright and permission notices, and the Apache-2.0 notices,
in copies or substantial portions of the adapted material.

## design-review (APEL Primitive 3 verdict loop)

The verdict-loop pattern in `skills/apel-verdict-loop/SKILL.md` is
adapted from davidgarciagordo/design-review@1db8af8d67a7bdf65a2ca1ace39e81fe50a4409a
(https://github.com/davidgarciagordo/design-review), as specified in
`docs/apel/design-primitives.md`. License: MIT, plus upstream
attribution; retain both. Retain the upstream copyright and permission
notices in copies or substantial portions of the adapted material.

## design-loop (APEL Primitive 3 iteration ledger)

The iteration-ledger pattern in `skills/apel-verdict-loop/SKILL.md` is
adapted from rithvikx/design-loop@15c420009ffdc79792f0ffde3ab8c7a4aaa51e89
(https://github.com/rithvikx/design-loop), as specified in
`docs/apel/design-primitives.md`. License: MIT. Retain the upstream
copyright and permission notices in copies or substantial portions of
the adapted material.
