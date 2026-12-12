# Demonstrativo anual no SAX Web — levantamento e decisões

- **Data:** 12/12/2026
- **Pedido:** "migre o Demonstrativo Anual Condomínio para o saxweb"
- **Chamado:** sem chamado (Melhoria interna)
- **Fontes:** desktop `../newsax` (ramo develop): `Forms And Units/CONTABIL/forms_relatorio/u_relDemonstrativoAnualCondominio.pas` e `.dfm`, `Forms And Units/u_menucontabil.pas` (linha 688, `Cad.Permissao('169','02')`); histórico do git (chamados 42810, 42977 e 49804, de 2023 a 2025, ALAC/Shopping); bancos locais (engepad e demo), só leitura.
- **Situação:** decisões aprovadas em 12/12/2026 (todas; na 1, a opção a).

## Como o desktop faz

- Menu Contábil > Contabilidade > Demonstrativo Anual de Condomínio, com a permissão 169.02 (item 169 - Previsão e Realização de receitas e despesas). Feito sob medida para o ALAC.
- Filtros: empresa (EXIGIR_EMPRESA traz a padrão), ano e mês; só o botão "Excel" gera o relatório.
- `qryPlano`: contas de resultado (TIPO R), sintéticas, ativas, de nível 3 e natureza devedora. `qrySaldos`: lê `contabil_saldos` só das competências com STATUS E.
- Doze colunas do ano, total e % sobre o total (`TotalizaHorizontal`); só aparecem contas com total positivo.
- Linhas fixas no código, pelo código reduzido da conta: Líquido 01 = 107 − 135 (energia − energia recuperada), Líquido 02 = 109 + 176 − 134 (outras despesas + impostos − recuperação de despesas), Líquido 03 = 143 − 152, Líquido 04 = 145 − 154; Subtotal 01 depois da 116, Subtotal 02 com a 140 (sequência 50); total geral; no fim a receita de faturamento 159, fora do total.
- Antes de ler, `ApurarSaldos` regrava `contabil_saldos` das contas de resultado nos meses abertos.
- Sem menu de contexto. Parâmetros: só o EXIGIR_EMPRESA.
- No engepad os mesmos códigos são outras contas (107 = Despesas com marketing, 109 = Resultado do exercício); o demo não tem nenhuma delas.

### Defeitos do desktop

1. Só serve a um cliente: contas e linhas de líquido e subtotal fixas no código.
2. Grava em outras tabelas: `ApurarSaldos` apaga e regrava os saldos das contas de resultado dos meses abertos, só com o movimento do mês e com a situação do mês escolhido (mês aberto pode ficar gravado como encerrado).
3. Meses abertos zerados: só lê competências encerradas.
4. Valores em módulo, com sinal pela natureza, e conta com total negativo ou zero omitida.
5. A linha "Líquido" leva o nome da última conta lida; o cabeçalho mostra a empresa padrão, não a escolhida.
6. O % divide por zero quando o total é zero.
7. "Visualizar" sem ação, opção Analítico/Sintético (RadioGroup1) ignorada, botão oculto e o procedimento `Organizar` sem uso.
8. Aceita qualquer empresa digitada, sem conferir a liberação de filial.

## Decisões aprovadas

1. **(a)** Linhas configuráveis em "Linhas do demonstrativo anual". Cada linha, em ordem, é de um tipo:
   - **contas**: uma ou várias somadas (analíticas ou sintéticas);
   - **líquido**: soma das N linhas de contas logo acima (N configurável, de 1 a 20, padrão 2);
   - **subtotal**: soma de todas as linhas de contas acima;
   - **informativa**: depois do total geral, fora dele, pelo lado natural da primeira conta (receita positiva).

   Cada analítica entra uma vez só, na linha da conta configurada mais próxima dela no plano: a sintética "Recuperação de despesas" não conta de novo a energia recuperada que tem linha própria. Total geral = soma das linhas de contas; % sobre o total geral; os dois automáticos.

   *Ajuste na implementação:* a proposta descrevia o líquido como "soma desde o último líquido ou subtotal". No ALAC há linhas de contas entre os líquidos (ex.: limpeza antes da energia), e essa regra somaria as duas. Por isso o líquido soma as N linhas de contas logo acima, o que refaz a estrutura do desktop sem código fixo.
2. Movimento de cada mês (débitos − créditos) calculado na hora pelos lançamentos, sem os lotes de apuração e encerramento (TIPO_LANCAMENTO A e E). Nada é gravado. Mês não encerrado marcado como provisório. Despesa positiva, crédito negativo em vermelho. Linhas zeradas só se pedidas.
3. Filtros: empresa (só as liberadas ao usuário; obrigatória com o EXIGIR_EMPRESA), ano, "até o mês" (padrão: o último encerrado no ano; os meses seguintes ficam vazios) e linhas zeradas.
4. Grid com descrição, 12 meses, total e %; líquido e subtotal em destaque; total geral; informativas abaixo. O clique numa linha de contas abre o Relatório razão (166.01) do ano até o mês escolhido; no valor de um mês, o razão daquele mês. Contas de resultado com movimento fora das linhas aparecem num aviso. Sem linhas, a tela explica como configurar.
5. Exportação XLSX (layout do desktop: conta, descrição, meses, total, %), CSV e PDF em paisagem.
6. Relatório com a 169.02. Configuração com a função nova **169.03 Configurar o demonstrativo anual** (banco e `PERMISSOES.xml`; o item 169 já está na árvore do desktop). As linhas podem ser consultadas com a 169.02 ou a 169.03.
7. Tabelas novas `contabil_demonstrativo_linha` e `contabil_demonstrativo_conta` (uma conta em uma linha só, chave única), sem linhas prontas (os códigos do desktop só valem no ALAC). Auditoria e histórico da configuração.
8. Relatório sem seleção, colunas escolhidas, filtro avançado nem prévia.
9. Desktop sem alteração, fora a 169.03 no XML.
10. Entrega completa: demo com plano de condomínio fictício e linhas, testes da API e de tela, wiki do relatório e da configuração, novidade, artefato e este documento.
11. Ramo `tarefa/demonstrativo-anual-condominio` a partir de `tarefa/resumo-balancete` (usa o cálculo do Balancete); o merge entra depois do Balancete e do Resumo do balancete.

## Configurar o ALAC (implantação)

Em Contábil > Linhas do demonstrativo anual, na ordem do relatório do desktop: uma linha de contas para cada despesa sintética de nível 3; depois da 107 e da 135, um líquido de 2 linhas ("Líquido energia"); a 109 com a 176 numa linha e a 134 na seguinte, com um líquido de 2 linhas; o mesmo para 143/152 e 145/154; os subtotais nas posições de hoje; a 159 como informativa. Conferir com o relatório do desktop de um mês encerrado.

## Onde ficou

- Banco: `scripts_banco/script_demonstrativo_anual.sql` (versão do desktop 4.4.0.3).
- API: `services/contabil/demonstrativo_anual.js`, `controllers/contabil/demonstrativo_anual.js`, `routes/contabil/demonstrativo_anual.js` (`/contabil_demonstrativo_anual`), testes em `test/contabil/demonstrativo_anual.test.js`; demo em `demo/dados/demonstrativo_anual.js`.
- Front: `accounting/annual_statement` (relatório) e `accounting/annual_statement_lines` (linhas).
