# Planilhas, impressões e consulta do Financeiro

Levantamento e decisões de 22/12/2026 (sem chamado, refatoração). Leva para o SAX Web as planilhas e impressões que faltavam
em Recebimentos, Pagamentos, Cheques emitidos, Contas movimento e Resumo de caixa do SAX desktop.

## Decisões aprovadas

| # | Recurso | Onde | Permissão |
|---|---|---|---|
| 1 | Excel e CSV com rateios: uma linha por parte do rateio; título sem rateio sai em uma linha | menu Exportar de Recebimentos e Pagamentos | 102.05 / 115.05 |
| 2 | Excel e CSV de cheques: títulos pagos, uma linha por cheque próprio ou de terceiros | menu Exportar de Pagamentos | 115.05 |
| 3 | Exportar cheques (CSV do desktop, só cheques de terceiros) | Mais ações de Pagamentos | 115.20 (o desktop conferia 115.03) |
| 4 | Detalhes da baixa: janela corrigida e PDF | Mais ações de Pagamentos | 120.08 |
| 5 | Layout RGBsys (TXT), até 500 títulos marcados, com aviso do que já foi exportado | menu Exportar de Recebimentos | 102.27 |
| 6 | Ver marcados: conferir, desmarcar, baixar ou gerar PDF | cabeçalho de Recebimentos | a da tela |
| 7 | Demonstrativo da atualização (Relatório Analítico de Títulos) em PDF | Juros e atualização, só com índice financeiro | 102.29 |
| 8 | Cheques recebidos usados em pagamentos e totais de cartão (Relatório Simples) | Relatório detalhado do Resumo de caixa | 155.01 |
| 9 | Imprimir cheque emitido na posição do texto da conta | Mais ações de Cheques emitidos | 117.08 |
| 10 | Configuração da impressão de cheques, com prévia | Contas movimento | 122.03 |

- Layout Gestor: não migrado. Importar o CSV de cheques na baixa: fora desta entrega.
- As permissões 141.07 e 143.07, que apareciam no acompanhamento, só decidem quais títulos aparecem.
- Sem script de banco e sem permissão nova.

## Diferenças do desktop

- Planilha com rateios: a parte paga em mais de um lançamento sai uma vez, com os nomes das contas juntos. No desktop a linha
  se repetia e o total passava do valor dos títulos.
- Detalhes da baixa: entram os títulos do mesmo `COD_BAIXA` (ou do mesmo cheque ou lançamento, nas baixas antigas) e os
  lançamentos de todos eles. Título que o usuário não pode ver é só contado.
- RGBsys: cada exportação fica no histórico do título, com o nome do arquivo.
- Cheque: a impressão é um PDF em A4, com ajuste em milímetros guardado no navegador por conta. O desktop manda texto direto
  para a impressora.

## Pontos técnicos

- `ct_mvto.CONFIGURACAO` é a mesma do desktop: marcadores `»A0` a `»A9` e `»B0` com o tamanho entre colchetes, aspas gravadas
  como `¤` e barra invertida como `¥`.
- `ct_pagar.HISTORICO` é BLOB: o desktop grava em latin1 e o SAX Web em UTF-8. `utils/texto_blob.js` lê os dois.
- A janela antiga da baixa de Pagamentos lia uma coluna que não existe em `che_emit`, e os cheques não apareciam.

## Conferência

Base de testes (só leitura): 49.389 pagamentos em 49.821 linhas e 7.255 recebimentos na planilha com rateios; 127 cheques em
89 títulos. **Falta conferir em cliente** o alinhamento do cheque num talão real e a leitura do TXT pelo RGBsys.
