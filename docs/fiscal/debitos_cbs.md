# Débitos de CBS

Tela do SAX Web em Contábil e Escrita > Relatórios gerenciais > **Débitos de CBS** (permissão 1060): confere a CBS dos
documentos que a empresa emitiu (o que ela deve) com o que a Receita apurou na Apuração Assistida da CBS. É a irmã da
tela Créditos de CBS/IBS (`creditos_cbs_ibs.md`), com a mesma credencial e a mesma busca diária.

Código: `services/fiscal/debito_cbs/`, `controllers/fiscal/debito_cbs.js`, rotas `/debito_cbs`. Banco:
`scripts_banco/script_debitos_cbs.sql` (versão do desktop 4.4.4.9). Testes: `test/fiscal/debito_cbs*.test.js`.

## Decisões (aprovadas em 21/12/2026)

| # | Decisão |
|---|---|
| 1 | Tela própria "Débitos de CBS", ao lado dos créditos. |
| 2 | Permissão 1060: .01 Consultar, .02 Buscar na Receita, .03 Justificar divergência, .04 Relatórios. A credencial continua na 1052.06. Entra também no `PERMISSOES.xml` e na árvore do Contábil do desktop. |
| 3 | A base é o XML autorizado (`xml_fatur.XML_NFE` / `XML_NFSE`, `xml_cte.XML_CTE`): é ele que a Receita recebeu. A CBS gravada nos itens (`mvto_produtos_ibscbs`) só gera aviso quando difere. |
| 4 | Entram NF-e e NFC-e (`cad_nf.CHAVE_NFE` com o CNPJ de uma filial como emitente), CT-e emitido (`cad_cte.CHAVE_CTE`) e NFS-e nacional (`cad_nf.COD_VERIFICACAO_NFSE` com 50 posições). Documento sem XML fica "Sem XML". |
| 5 | Compara a CBS destacada no XML com o apurado pela Receita, tolerância de R$ 0,05. |
| 6 | Situações: Confere, Valor diferente, Inconsistência na Receita (excedente), Cancelada no SAX com débito, Falta na Receita, Não emitida pelo SAX, Ajuste da Receita, Ainda não consultado, Sem XML, Sem CBS e Cancelada. A regra está em `regras.situacao()` (pura) e no CASE de `catalogo.expressoes().situacao`; o teste confere que os dois têm as mesmas situações. |
| 7 | Origem diferente de 0 é "Ajuste da Receita", com rótulo legível (`regras.ORIGENS`), ligado pela chave, sem regra própria. |
| 8 | Suspenso, inexigível e pagamento antecipado aparecem como colunas e selos, sem contar como divergência. |
| 9 | Faixa de resumo por período (apurado, extinto, suspenso, inexigível, saldo devedor); os créditos só como link. |
| 10 | O saldo é "segundo a Receita", com a ressalva de conferência. O DARF fica para a etapa 3. |
| 11 | Mesma credencial e mesma busca diária dos créditos; cota separada (4 por dia por API). A busca automática roda às 05:50, dez minutos depois da dos créditos, porque a credencial aceita uma solicitação por vez (trava em `credito_ibscbs_configuracao`). |
| 12 | Tabelas próprias: `debito_cbs_consulta`, `_documento`, `_oficial` e `_historico`. A consulta ficou separada da dos créditos (e não uma coluna `API` em `credito_ibscbs_consulta`) para não mexer no código dos créditos e porque a cota e o período coberto são por API. |
| 13 | Histórico de cada mudança dos valores informados pela Receita (`debito_cbs_historico`). |
| 14 | A filial vem da chave; o documento que só a Receita tem e cuja chave não é de uma filial aparece só para quem tem todas as filiais. |
| 15 | Trocar o ambiente da credencial apaga os débitos recebidos (`receita.limparAmbiente`, chamado pela configuração dos créditos). |
| 16 | "Justificar divergência" com motivo e log de auditoria; o documento sai de "Pendentes", mas a situação real continua visível. A justificativa vale só para a situação justificada (`JUSTIFICADO_SITUACAO`): se a situação mudar, ele volta às pendências. |
| 17 | Padrão completo da listagem: filtros, filtro avançado, colunas, exportação XLSX/CSV/PDF, prévia, Mais ações (abrir a nota, baixar o XML, ver créditos do período); filtro inicial "Pendentes". |
| 18 | Alertas no sino: busca que falhou, mais de 6 dias sem busca concluída, documentos novos em "Cancelada no SAX com débito" ou "Não emitida pelo SAX". |
| 19 | O simulador da Receita (`demo/receita_cbs_simulada.js`) responde os débitos; os testes usam o simulador. |
| 20 | Entrega com wiki "SAX Web: débitos de CBS", novidade, artefato e Swagger; sem parâmetro novo. |

## Situação do documento

Na ordem em que a regra decide:

1. Linha que só a Receita tem: "Não emitida pelo SAX" se há débito de origem 0, senão "Ajuste da Receita".
2. Cancelado no SAX: "Cancelada no SAX com débito" se o saldo devedor passa da tolerância, senão "Cancelada".
3. Sem XML: "Inconsistência" se a Receita marcou excedente, senão "Sem XML".
4. Excedente informado: "Inconsistência na Receita".
5. A Receita não informou: "Sem CBS" (nada destacado), "Falta na Receita" (a emissão está num período já coberto por
   uma busca concluída) ou "Ainda não consultado".
6. Diferença acima de R$ 0,05 entre o destacado e o apurado: "Valor diferente"; senão "Confere".

"Pendentes" = situação diferente de Confere, Sem CBS, Cancelada e Ajuste da Receita, sem justificativa válida.

## API da Receita (débitos)

`POST /apuracao-cbs/v2/debitos/{raiz do CNPJ}` (produção restrita: `prr-apuracao-cbs`), mesmo fluxo assíncrono dos
créditos (solicitação → tíquete → situação → download), pelo cliente comum `credito_ibscbs/cliente.js`
(`solicitarDebitos`). O arquivo traz `apuracao[{ pa: "MM/AAAA", debitos[{ origem, documento, chave, emissao,
registro, atualizacao, cbs: { excedente, apurado, inexigivel, suspenso, pgtoAntecipado, extinto, saldoDevedor } }] }]`;
valores zero são omitidos, menos `apurado` e `saldoDevedor`. A leitura (`arquivos.lerDebitos`) recusa arquivo de outro
CNPJ e período inválido.

Período coberto por busca (`receita.cobertura`): a primeira, do dia 1º do mês até ontem; as seguintes, desde a anterior,
no máximo 8 dias para trás (janela da Receita); sem busca nos últimos 3 meses, volta ao dia 1º. O dia de hoje fica de
fora (o documento pode ainda não ter chegado à apuração).

## Servidor

As mesmas variáveis dos créditos: `CBS_LIBERADO=S` libera a chamada à Receita (sem ela só o simulador local responde),
`CBS_URL_API` aponta para o simulador, `CBS_AGENDADO=S` liga as rotinas (`cron.js`: busca 05:50, conferência a cada
5 minutos, aviso de lacuna 07:30), nunca com `SAX_SEM_CRON`. A credencial é cifrada com `DFE_CHAVE_CRIPTOGRAFIA`.

## Demo

`demo/dados/debitos_cbs.js` grava vendas fictícias de uma de cada situação, faz duas buscas na Receita simulada (a
segunda com uma nota quitada, para o histórico) e justifica uma. Grava a parte `debitos` do arquivo da Receita simulada
sem apagar a dos créditos (e o gerador dos créditos mantém a dos débitos).

## Limites conhecidos

- Os rótulos das origens são traduções dos nomes oficiais; conferir com dados reais quando a credencial de produção
  restrita estiver liberada.
- A NFS-e nacional é reconhecida pela chave de 50 posições em `COD_VERIFICACAO_NFSE`; NFS-e municipal (sem chave
  nacional) não entra.
- O DARF do saldo devedor fica para a etapa 3.
