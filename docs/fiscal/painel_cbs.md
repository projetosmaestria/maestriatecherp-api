# Painel e alertas da CBS (etapa 4 da Apuração Assistida da CBS)

Decisões aprovadas em 22/12/2026, como recomendadas, sem chamado (Melhoria interna: painel e alertas da CBS no SAX Web).
Etapas anteriores: Créditos de CBS/IBS (`creditos_cbs_ibs.md`), Débitos de CBS (`debitos_cbs.md`), DARF da CBS
(`darf_cbs.md`) e Pagamentos de CBS (`pagamentos_cbs.md`). Este ramo sai de `tarefa/pagamentos-cbs`.

## Decisões

| # | Decisão |
|---|---|
| 1 | A etapa não faz consulta nova à Receita: painel e alertas usam o que as buscas já gravaram (não gasta cota). |
| 2 | Tela nova **Painel da CBS** em Contábil e Escrita > Relatórios gerenciais (`accounting/cbs_panel`), em formato de painel (não é listagem). Permissão nova **1064** (.01 Consultar). Cada bloco respeita a permissão da tela de origem (1052.01 créditos, 1060.01 débitos, 1063.01 pagamentos; DARF segue a do débito/crédito): sem ela, o bloco aparece com cadeado e o caminho para liberar. |
| 3 | Semáforo por empresa (filial liberada ao usuário), com os motivos escritos. **Crítico**: credencial recusada; alguma das quatro buscas (créditos, débitos, pagamentos, recolhimentos) sem sucesso há mais de 6 dias (risco da janela de 8 dias); nota cancelada no SAX com débito; nota não emitida pelo SAX; DARF vencido. **Atenção**: divergências pendentes (débitos e créditos), DARF vencendo, pagamento pendente, crédito travado há mais dos dias do parâmetro. **Em dia**: nenhum dos casos. Credencial e buscas são da raiz do CNPJ e valem para todas as filiais dela. |
| 4 | Blocos com link para a tela já filtrada: **Buscas** (as quatro APIs: última concluída, cota do dia usada/restante, próxima busca automática, última falha), **Débitos** (saldo devedor do período segundo a Receita, pendentes por situação), **Créditos** (a apropriar, apropriado, crédito travado), **DARF** (vencendo e vencidos), **Pagamentos** (pendentes por situação). |
| 5 | **Crédito travado**: fornecedores com crédito "Aguardando o fornecedor" há mais dos dias do parâmetro (padrão 30), com o valor parado; o atalho abre Créditos filtrado (lá já existe "Pagar a CBS no lugar do fornecedor"). |
| 6 | Créditos passam a avisar como os débitos: falha da busca automática avisa quem tem 1052.01; a rotina das 07:30 também avisa mais de 6 dias sem busca de créditos concluída. |
| 7 | **Credencial recusada** (token negado pela Receita): aviso imediato a quem tem 1052.06, com o passo para gerar nova credencial; a empresa fica Crítico no painel. Um aviso por recusa (não repete a cada tentativa até a credencial ser regravada ou voltar a funcionar). |
| 8 | **Nova tentativa automática**: se a busca automática de uma API falhar, tenta de novo às 12:00 e às 18:00 (só a API que falhou e só quando ainda há cota). Sem segunda busca diária quando deu certo. |
| 9 | **Crédito travado**: aviso semanal (segunda, 08:00) por empresa com o total parado há mais dos dias do parâmetro, para quem tem 1052.01. Não é um aviso por nota. |
| 10 | **Formato novo da Receita**: campo, origem ou situação que o SAX não conhece não impede o processamento; o caso é registrado e os supervisores recebem um aviso, uma vez por tipo de novidade (API + caminho do campo ou valor). |
| 11 | **Fechamento do período**: no dia do parâmetro (padrão 10) do mês seguinte, aviso se o período anterior ainda tem divergências pendentes ou saldo devedor sem DARF. |
| 12 | Críticos continuam imediatos (falha da busca, credencial recusada, cancelada no SAX com débito, não emitida pelo SAX, DARF vencido). Os de **atenção** viram um **resumo diário às 08:00**, um por usuário, só quando houver novidade desde o último resumo (ex.: "CBS: 4 pontos de atenção"). Isso substitui os avisos um a um de atenção de Débitos, DARF (vencendo, baixado sem confirmação) e Pagamentos (título em aberto, sem DARF no SAX, valor diferente, cliente com título a receber em aberto, não abatido). Canal: só o sino (aparece também na bandeja do desktop). E-mail fica para depois. |
| 13 | Parâmetros novos da empresa (bloco "Contábil: alertas da CBS" em Parâmetros da empresa, catálogo `utils/parametros_catalogo.js`): **Dias para considerar o crédito travado** (padrão 30, 1 a 365) e **Dia do aviso de fechamento do período** (padrão 10, 1 a 28; o prazo oficial de contestação ainda precisa ser confirmado com o contador). |
| 14 | Simulador: credencial recusada, falha em uma das APIs e campo desconhecido. Demo: uma empresa em cada situação do semáforo, para os prints. |
| 15 | Entrega: post novo "SAX Web: painel da CBS", revisão dos posts de Créditos (9806), Débitos (10385), Pagamentos (10458) e Parâmetros da empresa (3727); novidade; artefato; Swagger; permissão no XML/TRV do desktop; script com a versão do desktop. |

Fora desta etapa: webhook da Receita, IBS (Comitê Gestor sem API), onboarding guiado da credencial (etapa 0), precificação
(fase 3 do plano) e o monitor interno da Xkey com todas as bases (etapa própria, precisa de tela fora do SAX do cliente).

## Resumo diário (decisão 12)

- Situação "P" (pendente/atenção) no sino; título "CBS: N pontos de atenção"; mensagem com uma linha por motivo
  (ex.: "Débitos: 3 com valor diferente"; "DARF: 1 vence em 2 dias"; "Créditos: R$ 1.234,56 travados com 2 fornecedores");
  link para o Painel da CBS.
- Cada usuário recebe só os motivos das telas que ele pode consultar e das filiais liberadas a ele.
- "Novidade" = algum motivo novo ou que aumentou desde o último resumo enviado ao usuário (guardado por usuário e motivo).
- Os avisos críticos de cada tela continuam como estão (imediatos). Os de atenção listados na decisão 12 deixam de sair um a
  um e entram no resumo.

## Rotinas

| Hora | Rotina |
|---|---|
| 05:40 / 05:50 / 06:00 | buscas já existentes (créditos, débitos, pagamentos e recolhimentos) |
| 12:00 e 18:00 | nova tentativa das buscas automáticas que falharam no dia (decisão 8) |
| 07:30 | sem busca recente: débitos, pagamentos e agora créditos (decisão 6) |
| 08:00 | conferência do DARF (críticos imediatos) + resumo diário de atenção (decisão 12) + fechamento do período no dia do parâmetro (decisão 11) |
| segunda 08:00 | crédito travado (decisão 9) |

## Conferir em produção restrita

- Formato exato da recusa da credencial (status e corpo) para separar "credencial recusada" de instabilidade da Receita.
- Campos novos que a Receita já mande hoje e que precisem entrar na lista dos conhecidos.
