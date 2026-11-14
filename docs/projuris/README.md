# Integração SAX × ProJuris (contas a receber) no SAX Web

Plano aprovado em 14/11/2026 (cliente: base `estefani`). Desktop de referência:
`newsax/Forms And Units/_Shared/integracoes/projuris/uIntegracaoProJuris.pas`.

## Segurança (o cliente só tem o ProJuris de produção)

| Variável | Padrão | Para quê |
|---|---|---|
| `PROJURIS_URL_API` | `https://api.projurisadv.com.br` | base das chamadas (`/adv-service/...`) |
| `PROJURIS_URL_AUTH` | `https://apigw.projurisadv.com.br/auth/token` | autenticação (`grant_type=password`) |
| `PROJURIS_LIBERADO=S` | (vazio) | sem ela nenhuma chamada sai para endereço que não seja local: a API de desenvolvimento e o demo nunca chamam o ProJuris real |
| `PROJURIS_AGENDADO=S` | (vazio) | liga as rotinas (fila a cada minuto, sincronização a cada 10 min); `demo/sem-cron.js` desliga sempre |
| `PROJURIS_LIMITE_POR_MINUTO` | 400 | chamadas por minuto por conta do ProJuris (o ProJuris aceita ~480) |

No servidor do cliente: `PROJURIS_LIBERADO=S` e `PROJURIS_AGENDADO=S` (só num servidor da API, para a fila não rodar
em dois lugares). Demo e testes usam `demo/projuris_simulado.js` (porta 3098 no `demo/subir.sh`).

Client ID, client secret, usuário e senha ficam na tabela do desktop (como a Conciliadora): nunca voltam nas
respostas (`possui_*`), nem no log (só "configurado/alterado"); trocar o acesso apaga o token. O token é o mesmo do
desktop (`ACCESS_TOKEN`/`VALIDADE_ACCESS_TOKEN`), renovado 5 min antes de vencer; 401 renova e repete; 429 espera o
`Retry-After` (até 5 vezes).

## Baixa e estorno (prioridade)

- O serviço único de baixa (`services/financeiro/baixa/titulo.js`: `gravarBaixa`, `limparBaixa`, `baixarOriginador`,
  `limparBaixaReceber`, `dividirParcial`) chama `projuris/fila.marcar()` **na mesma transação**: título com vínculo
  (`ct_receb_projuris`) de empresa com a integração ligada ganha a pendência no formato do desktop
  (`pendencias_integracao`: `CONTA_RECEBER`, `ID_OBJETO = VALOR = título`, `tabela_preco_id = 0`, `API = PROJURIS`).
  Nada é enviado durante a baixa. `CONTEUDO_JSON` (ignorado pelo desktop) guarda a origem, os eventos, a data real do
  estorno e o título do restante da baixa parcial.
- O envio olha o estado atual do título (como `integrarContaReceber` do desktop): pago e sem `DATA_BAIXA` no vínculo →
  `POST /pagamento/baixa-unitaria`; em aberto com `DATA_BAIXA` → `POST /pagamento/estorno`; baixa+estorno antes do envio
  se anulam.
- Valores (documentação `json_PagarReceberBaixaUnitariaWs`, https://docs.projurisadv.com.br/ui/swagger.json): o endpoint
  aceita `descontos`, `juros` e `multa` separados — enviados como DESCONTO, JUROS + ACRESCIMO e VALOR_MULTA do título.
  Título pago com valor diferente sem juros/desconto lançados: a diferença vai para juros ou desconto (regra do
  desktop). O estorno (`json_PagarReceberBaixasWs`) não tem desconto nem multa: vai com `dataEstorno` = data real do
  estorno (guardada na pendência), `situacao = ABERTO`.
- 412 `erro.validacao.pagamento.baixado`, ou qualquer 4xx em que o ProJuris já está no estado desejado (conferido com
  `GET /receita-despesa/:id`), conta como sincronizado.
- Baixa parcial: o ProJuris cria uma parcela com o restante; depois do envio ela é ligada ao título do restante criado
  pelo SAX (não é importada de novo). A importação também espera enquanto houver pendência na fila para títulos da
  mesma receita.
- Fila: sucesso apaga a pendência (como o desktop) e grava o log do desktop; erro grava `RESULTADO` e a tentativa
  (repetição automática até 5 vezes, 10/20/40/80 min). Tela "Pendências de integração": enviar (433.108), excluir (433.112).
- Concorrência: trava nomeada por base (`GET_LOCK`). O desktop com "integração automática" pode processar a mesma
  fila; um envio em dobro cai no 412/estado e é tratado como sincronizado.

## Sincronizações (a cada 10 min, por conta do ProJuris)

Unidades → centro de custo / projeto / atividade; clientes alterados desde a última passada (em partes, cursor em
`projuris_sincronizacao`; mesmo CPF/CNPJ sem vínculo é ligado em vez de duplicar; o ProJuris pode sobrescrever o
cadastro); títulos emitidos desde a última passada (3 dias de folga; 30 dias na primeira); conferência de 150
receitas por rodada → `projuris_diferenca` (nada é excluído; o usuário confirma). Títulos não importados →
`projuris_titulo_erro` com o motivo. Erros avisam no sino quem tem 433.107 (clientes: 433.106), no máximo a cada 6 h.

**Empresa do título importado**: a do tipo de recebimento achado pelo par (tipo de pagamento, conta) da parcela
(`tip_rece.FILIAL`, regra atual do desktop); sem empresa no tipo, a da integração. Medição na estefani: os títulos
antigos ficaram quase todos na empresa 1 (regra anterior do desktop) e os recentes seguem o tipo de recebimento.

## Campo "Código no ProJuris" nos cadastros (etapa 5)

Como as abas ProJuris do desktop (`CadConta.pas`, `u_cadastroplanofinanceiro.pas`, `CadVendedores.pas`,
`CadTipoRecebimento.pas`, visíveis só com `integracaoAtivaLogin`), o campo só aparece quando alguma empresa liberada ao
usuário tem a integração ligada (`GET /projuris/ativa`). Marcação única em `app/Views/includes/campo_projuris.php` e
`public/dist/js/helpers/projuris_campo.js` (front); validação, leitura e gravação em `utils/projuris_campo.js` (API).

| Cadastro (tela web) | Coluna | Tipo | Lupa (`GET /projuris/cadastros/:tipo`, modal `abrirBusca`) |
|---|---|---|---|
| Tipos de pagamento/recebimento (`financial/receipt_type`) | `tip_rece.PROJURIS_ID` | texto | `tipos_pagamento` (BOLETO, PIX...; textos antigos do desktop, ex. "Cartão de crédito", viram o código ao gravar) |
| Contas movimento (`financial/movement_accounts`) | `ct_mvto.PROJURIS_ID` | texto (número) | `contas` |
| Plano financeiro (`financial/financial_plan`) | `plano_financeiro.PROJURIS_ID` | texto (número) | `planos` |
| Colaboradores (`general/collaborators`) | `cad_vend.PROJURIS_ID` | texto (número) | `usuarios` |
| Centros de custo (`financial/costs_center`) | `centro_custo.PROJURIS_ID` | int | `unidades`, nível 1 |
| Projetos (obras) (`financial/projects`) | `projeto.PROJURIS_ID` | int | `unidades`, nível 2 |
| Clientes (`general/clients`, alterar/visualizar) | `cad_clie.PROJURIS_ID` | int | sem lupa (o ProJuris não tem consulta de pessoas na API; a sincronização liga) |
| Atividades do projeto | `projeto_atividades.PROJURIS_ID` | int | **pendente**: não há tela de cadastro de atividades no SAX Web (a sincronização liga, nível 3) |

- Gravado só quando `projuris_id` vem no corpo (campo visível): telas e chamadas que não o mandam mantêm o código.
  Vazio grava `NULL`. Formato conferido na API (422 "Código no ProJuris: ..."); permissão = a de alterar a própria tela.
- Leitura e gravação em SQL próprio (fora dos models): base com desktop anterior a 05/2026 sem a coluna continua
  funcionando (leitura `null`, gravação ignorada). No colaborador entra como campo `opcional` de `colaborador_cadastro`;
  na conta movimento, como campo do desktop (`DESKTOP`, conferido em `information_schema`).
- Auditoria com o rótulo "Código no ProJuris" (antes/depois). Coluna e campo do filtro avançado "Código no ProJuris"
  (grupo Integração) nos catálogos das sete listagens; a exportação XLSX/CSV segue as colunas escolhidas.
- `GET /projuris/cadastros/:tipo` aceita `texto` (modal padrão) além de `busca`.

## Pendências de integração: colunas e filtro avançado

Catálogo em `controllers/geral/pendencias_integracao_filtros.js` (CAMPOS + COLUNAS + filtros prontos), `avancado` e
`somente_total=1` na listagem, telas registradas em `grid_preferencia.js` e `filtro_salvo.js`; a exportação XLSX/CSV
segue as colunas do usuário (o PDF mantém o layout).

## Defeitos do desktop não copiados

Filtro "vencimento" que filtrava por pagamento; reconciliação que excluía títulos e procurava cliente pelo nome;
existência por trecho de texto no JSON; envio síncrono dentro da baixa; juros/desconto misturados e multa zerada;
estorno com a data do envio; erros engolidos; títulos com erro só num relatório em tela; consultas só da 1ª página;
412 como erro eterno; `'' is not a valid integer` (conta sem código ProJuris agora dá mensagem clara e usa a conta da
parcela no ProJuris quando houver).
