# Pagamento do frete no cadastro do MDF-e e MDF-e encerrado só no SAX

Etapa 2, parte B, aprovada em 22/12/2026. Código: `services/vendas/mdfe_cadastro/pagamento_frete.js` (regras, leitura e gravação), `exigencias.js` e `services/fiscal/sysnf/mdfe_payload.js` (`infPag`). Tabelas: `scripts_banco/script_mdfe_pagamento.sql` (`mdfe_pagamento`, `mdfe_pagamento_componente` e `mdfe_pagamento_parcela`).

## Decisões

1. **Origem**: com algum pagamento gravado no MDF-e, a transmissão usa só ele. Sem nenhum, vale o das parcelas do CT-e, como no desktop. Nunca os dois juntos. `pagamento_origem` diz qual vai no XML: `MDFE`, `CTE` ou nulo.
2. O MDF-e aceita mais de um pagamento (até 50, com até 50 componentes cada).
3. **Obrigatório** só no transporte para terceiros com um único documento (rejeição 302). O pagamento gravado satisfaz a exigência, inclusive com NF-e.
4. Alterar sem o campo `pagamentos` mantém o que está gravado; a lista vazia apaga.
5. Excluir o MDF-e apaga os pagamentos pela chave estrangeira, também quando a exclusão é pelo desktop. Se o MDF-e for transmitido pelo desktop, o pagamento informado aqui não vai: ele só conhece o do CT-e.
6. Banco sem as três tabelas: a opção volta `disponivel: false`, o pagamento é recusado ao gravar e o resto funciona como antes.

## Regras ao gravar

Todos os problemas voltam de uma vez (422). Os valores são comparados em centavos e com mais de duas casas são recusados.

| Campo | Regra |
|---|---|
| Responsável | CPF ou CNPJ válido; nome opcional, de 2 a 60 caracteres |
| Contrato | Maior que zero e igual à soma dos componentes |
| Componentes | Ao menos um, cada valor maior que zero; Outros exige descrição de 2 a 60 caracteres |
| A prazo | Ao menos uma parcela, número de 1 a 999 sem repetir, data que existe, valor maior que zero; adiantamento mais parcelas igual ao contrato |
| À vista | Parcelas, adiantamento e antecipação são recusados, não descartados |
| Antecipar o adiantamento | Exige o valor do adiantamento |
| Recebimento | Só os campos do tipo escolhido; os dos outros são recusados |
| Conta bancária | Banco de 3 a 5 números e agência de até 10, sem o dígito |
| PIX | E-mail, CPF ou CNPJ só com números, telefone `+55` com DDD ou chave aleatória, até 60 caracteres |
| Instituição | CNPJ válido |

As somas são regra do SAX: o leiaute não as confere. A prévia da transmissão repete a conferência. CNPJ com letras é recusado com mensagem própria: a nota técnica do MDF-e manda não usar o alfanumérico até nova nota.

## XML (`infPag`)

`tpComp`: vale-pedágio 01, impostos 02, despesas 03, frete 04, outros 99. `indPag`: à vista 0, a prazo 1. `vAdiant`, `indAntecipaAdiant` (1), `infPrazo` (`nParcela` com três dígitos) e `tpAntecip` (não permite 0, permite 1, com confirmação 2) só a prazo. `indAltoDesemp` 1 ou sem a tag. `infBanc` com um só: `codBanco` e `codAgencia`, `PIX` ou `CNPJIPEF`.

## MDF-e encerrado só no SAX

O desktop marcava E com qualquer retorno. Quando "Consultar na SEFAZ" devolve 100 sem o evento de encerramento num MDF-e com situação E, ele volta a A, com a data e a hora do encerramento zeradas e o motivo gravado; a mensagem diz que continua aberto na SEFAZ e precisa ser encerrado (`reaberto: true`), e o histórico guarda a data que havia. O cancelado (C ou `CANCELADA = 'S'`) nunca reabre, nem se foi cancelado durante a consulta. Resposta sem o 100 não muda nada.

## A confirmar

- **Homologação real**: o XML foi conferido nos XSD oficiais, sem envio à SEFAZ. O SysNF em `SEFAZ_MODO=simulado` não responde a consulta, então a reabertura só foi testada com a resposta simulada na API.
