# Condomínio e publicidade a receber: implementação

Decisões em `01_decisoes.md` (8 a 12). Nenhuma mudança no banco e nenhuma permissão nova: a tela usa a 169.02, como a
Taxa de inadimplência, e os títulos seguem também a 102.01 (Recebimentos).

## API

| Rota | O que devolve |
|---|---|
| `GET /contabil_condominio_publicidade?filiais=1,2&mes=AAAA-MM` | as cinco linhas, com o valor por empresa, o total e a quantidade de títulos |
| `GET /contabil_condominio_publicidade/titulos?filiais=&mes=&tipo=` | os títulos de um valor (até 2.000) |
| `GET /contabil_condominio_publicidade/opcoes` | empresas liberadas, empresas do início e mês atual |

Código: `services/contabil/condominio_publicidade.js`, `controllers/contabil/condominio_publicidade.js` e
`routes/contabil/condominio_publicidade.js`. A leitura dos títulos (`listarTitulos`) é a mesma da Taxa de inadimplência.

## Regras

- **Posição**: o último dia do mês; no mês corrente, hoje.
- **Vencido**: a regra da Taxa de inadimplência (vencimento até a posição e sem pagamento até o fim do mês). O que vence
  hoje ainda não está vencido.
- **A vencer**: vence depois da posição, sem pagamento, e já existia nela: lançado até o fim do mês, gerado por
  agrupamento ou o que falta de um título lançado até ele.
- **Recebido antecipado**: vence depois da posição e já estava pago. Não entra no total.
- **Total em aberto**: vencido mais a vencer.
- **Vencido dos últimos 12 meses**: a parte do vencido com competência nos 12 meses que terminam no mês.
- **Pago em parte**: a baixa parcial deixa no título o que foi recebido e cria outro título com o que falta. Entra só o
  que falta.
- **Agrupados**: entra o título gerado, e não os de origem.

## Tela

`accounting/condominium_receivable`, em Contábil e Escrita > Contabilidade > Previsto e realizado. Também abre por
Competências > Mais ações, na empresa e no mês da competência. A janela de títulos é
`public/dist/js/accounting/utils/titulos_receber.js`, usada também pela Taxa. Exporta em XLSX, CSV e PDF.

## Conferência

- Base local, quatro meses: Vencido e Vencido dos últimos 12 meses iguais aos da Taxa de inadimplência; vencido mais a
  vencer igual ao total; cada lista de títulos soma o valor da tela.
- Testes: `test/contabil/condominio_publicidade.test.js`. Demo: `demo/dados/condominio_publicidade.js` (empresas 3 e 4).
