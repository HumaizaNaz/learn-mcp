# Tool design comparison

A deliberately poor alternative is `do_stuff(data: string)`, with no description. It does not say whether it creates, reads, or deletes a note; the model must guess the meaning of `data` and cannot reliably infer its side effects.

The four separate tools name the intended action, validate their inputs, and describe when to use them. Read and delete annotations help clients surface appropriate permissions. Structured outputs give clients stable fields while the text gives a short summary.
