# Rastreabilidade (lote) no XML da NF-e e da NFC-e pelo SysNF

Levantado e aprovado em 25/12/2026 ("sim", 13 decisões). Fontes: `../newsax` (ramo develop, só consulta), esta API e o SysNF.

## Como era

- A API gravava `mvto_produtos_rastreabilidade` (uma linha por item) com `INFORMAR_RASTREABILIDADE_VENDAS = 'S'`, mas o corpo enviado ao SysNF (`services/fiscal/sysnf/nfe_payload.js`) não a levava.
- O SysNF não montava o grupo `rastro` em nenhum dos modelos.
- O desktop (`VENDAS/NFe.pas` 9100–9155) monta o `rastro` só dentro do grupo de medicamento (NCM 3001 a 3006), com uma linha por item.

## Decisões

1. NF-e e NFC-e juntas (mesma montagem).
2. Vale para todo item com rastreabilidade, não só medicamento.
3. Continua o parâmetro `INFORMAR_RASTREABILIDADE_VENDAS`; desligado, nada vai.
4. Item de vários lotes leva todos, lidos de `mvto_lotes_series`. A tabela `mvto_produtos_rastreabilidade` continua com uma linha por item, porque o desktop faz `left join` nela e duas linhas repetiriam o item.
5. O digitado na nota vale no lugar dos lotes do movimento.
6. Lote sem fabricação ou validade: o item vai sem a rastreabilidade, com aviso. Nenhuma data é inventada e nada vai pela metade.
7. Série sem número de lote não vai.
8. Quantidade na unidade do documento, com 3 casas.
9. Validade anterior à fabricação (rejeição 870) e fabricação futura (877) são recusadas antes de transmitir. No SAX PDV a venda fica gravada e a NFC-e, pendente.
10. No SysNF, campo opcional do item (`rastreabilidade`), conferido antes de assinar. Quem não envia não muda.
11. O DANFE mostra lote, quantidade e validade.
12. Fora desta entrega: grupo de medicamento (`med`, com `CODIGO_ANVISA` e `PRECO_MAXIMO_CONSUMIDOR`), dados do veículo novo (`veicProd`, gravados e ainda não enviados) e `EXTIPI` (enviado pela API e ignorado pelo SysNF).
13. Sem mudança de banco nem de permissão.

As rejeições 870, 873 e 877 foram conferidas em fontes secundárias; o texto da nota técnica oficial não foi localizado.

## Onde está

- Regras puras: `lotesParaNota` e `conferirDatas` em `services/financeiro/rastreabilidade_nfe.js`.
- Leitura: `rastreabilidadeDosItens` em `services/fiscal/sysnf/nfe.js`. A prévia (`GET /sysnf/{nfe,nfce}/:id/previa`) devolve `avisos`.
- O aviso de "vários lotes" ao gravar a nota só aparece quando ela não sai pelo SysNF.
- SysNF: `src/sysnf/core/rastreabilidade.py` e `docs/nfe_modelo55.md`.

**Ordem de publicação:** o SysNF antes. Com o SysNF antigo o campo é ignorado e a nota sai sem o lote, como antes.
