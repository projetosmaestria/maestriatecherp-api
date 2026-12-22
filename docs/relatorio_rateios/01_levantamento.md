# Relatório de rateios no SAX Web

Levantamento do desktop e decisões aprovadas em 22/12/2026 (sem chamado: refatoração).

## Origem no desktop

- Tela: `TFrm_relatorioRateios` em `_Shared/forms_relatorio/u_relatorioRateios.pas`, modelo `relatorioRateios.fr3`.
- Menu: Financeiro > Relatório de Rateios (`u_menufinanceiro.pas`, `MenuRelRateiosClick`), exige a 102.33 **e** a 115.21.
- Tabelas: `${DB_PREFIX}_financeiro.ct_rateio` com `ct_receb` ou `ct_pagar`; nomes em `_principal` e `_publico`.
- Filtros: empresa, período (lançamento ou vencimento, do 1º dia do mês até hoje), cliente, fornecedor e
  pagamentos/recebimentos. Agrupar por nenhum, plano financeiro, centro de custo, projeto ou atividade.
- Não lê parâmetros do sistema nem da empresa.

### Defeitos encontrados no desktop (não reproduzidos)

1. O título original e o gerado por agrupamento entram juntos: o valor conta em dobro.
2. "Todas" as empresas inclui as não liberadas ao usuário.
3. Quem tem só uma das duas permissões não abre a tela.
4. O total soma os percentuais de títulos diferentes.
5. O botão Excel não tem ação.

## Revisão do banco (base de testes, só leitura)

- `ct_rateio`: 1.451 linhas, todas de pagamentos. 74 sem título ligado (não aparecem, como no desktop).
- 573 linhas são de títulos agrupados em outro (R$ 426.656,05 de R$ 1.145.707,06).
- 80 de 945 títulos têm a soma do rateio diferente do valor (mais de R$ 0,02).
- Índices em `PAGAR_ID`, `RECEBER_ID`, datas, empresa e fornecedor/cliente. Sem plano, centro ou projeto inexistente.
- 4 linhas têm `ct_rateio.AGRUP_DESTINO` preenchido com o título fora de agrupamento (agrupamento desfeito): por isso
  a regra dos agrupados usa o campo do **título**, não o da linha.
- Sem alteração de estrutura: nenhum script de banco.

## Decisões aprovadas (22/12/2026)

1. Tela Financeiro > Relatórios gerenciais > Relatório de rateios (`financial/apportionment_report`).
2. (a) Abre com a 102.33 **ou** a 115.21; cada uma mostra o seu lado. Sem código novo de permissão.
3. Títulos agrupados fora por padrão, com opção de só os agrupados ou todos.
4. Analítico (padrão, como o desktop) e Sintético.
5. Agrupar pelos 5 do desktop, mais cliente/fornecedor e empresa; projeto e atividade só com o módulo de projetos.
6. Filtros do desktop, mais data de pagamento, situação e filtro avançado.
7. Totais de valor rateado e quantidade de títulos, com recebimentos e pagamentos separados; percentual só na linha.
8. Mostra o valor gravado; título em que a soma não fecha vem com aviso e tem o filtro pronto "Rateio diferente do título".
9. Visibilidade das listagens de Recebimentos e de Pagamentos, com as empresas liberadas.
10. Colunas escolhidas, exportação XLSX/CSV/PDF, abrir o título pela linha, wiki, novidade, testes e artefato.

## Diferença para os outros relatórios gerenciais

Recebimentos e Pagamentos dividem o valor do título na proporção do rateio (o total do título se mantém). Aqui só
entram títulos rateados, com o valor e o percentual **gravados** em cada linha.
