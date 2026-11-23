# Ocorrências de entrega (OCOREN) — decisões e etapa 1 (22/11/2026)

Levantamento: [levantamento.md](levantamento.md). As 17 decisões da seção 7 foram **aprovadas** pelo usuário em 22/11/2026,
com as respostas abaixo às perguntas da seção 5.

## 1. Respostas do usuário

| # | Pergunta | Resposta |
|---|---|---|
| 1 | Base para medir | `mega_*` no 192.168.100.241 (empresa MBM), só leitura. **Não foi medida**: o 241 estava inalcançável desta máquina em 22/11/2026 (`ENETUNREACH`, sem VPN). A estrutura foi conferida na engepad local (mysql56). Medir volume e órfãos de `codigo_rastreamento`/`historico_codigo_rastreamento` no `mega_principal` quando houver rede (lembrando que nas medições anteriores o `mega_principal` estava vazio por restauração incompleta). |
| 2 | Layouts | 3.1 (PROCEDA, do PDF do usuário, 120 posições) e 5.0 (manual da Intelipost, 250 posições). Posições em `services/vendas/ocoren/leitor.js`. No 343 do 3.1, o "nome do recebedor" (A76 na 45) traz um número no fim no arquivo real: tratado como texto livre. |
| 3 | Como o arquivo chega | Por e-mail. Nesta entrega a importação é por **upload**; captura automática (caixa de e-mail) fica como pendência futura (decisão 17). |
| 4 | Coleta | **67 e 00** contam como coleta. |
| 5 | 91 "Entrega programada" | Conta como **entrega** (o desktop fazia de propósito) — mantido, mas pelo configurador. |
| 6 | Quem avisar | **Configurador** por código: efeito (marca a entrega, marca a coleta, problema, só informa) e quem é avisado pelo sino (vendedor do pedido, colaboradores e grupos de usuários escolhidos). |
| 7 | Devolução/recusa | **Só informa** (sem movimento, sem mudar pedido/nota). |
| 8 | Relatórios do desktop | Os dois são usados: a API entrega os dados dos dois formatos (por nota e agrupado por ocorrência), já corrigidos (D9); o PDF fica com o front (etapa 2). Detalhes na seção 7. |

## 2. Efeitos padrão (configurador)

Códigos sem linha em `ocorrencia_entrega_codigo` usam o padrão de `services/vendas/ocoren/codigos.js`:

| Efeito | Códigos | O que faz |
|---|---|---|
| Marca a entrega (`ENTREGUE`) | 01, 02, 31, 91 (como o desktop), 24 (reentregue ao cliente destino, etapa 2) e 105 (5.0: entregue no cliente pelo redespacho) | `codigo_rastreamento.DATA_ENTREGA` = data/hora da ocorrência, **só se vazia** |
| Marca a coleta (`COLETA`) | 00, 67 | `DATA_COLETA`, **só se vazia** (decisão 7: o desktop sobrescrevia) |
| Problema (`PROBLEMA`) | recusas, devoluções, avarias, extravios, retenções, endereço/cliente não localizado (03–18, 23, 25–28, 30, 32, 33, 35–38, 41, 42, 45, 51, 53–57, 59–64, 66, 71, 73–75, 77–82, 85, 86, 88–90, 92–94, 96, 97, 100–103) | só o histórico; aparece como problema nos filtros |
| Só informa (`INFORMA`) | os demais (inclusive 21) | só o histórico |

Avisos: os códigos de **problema** avisam o vendedor do pedido por padrão (etapa 2, `codigos.avisarVendedorPadrao`, sem carga no banco); os demais não avisam ninguém até serem configurados. Todo código,
qualquer que seja o efeito, grava no histórico do rastreio (`ORIGEM_ACAO = ARQUIVO_OCORREN`, `TIPO_ACAO` = `DESCRICAO` =
"NN - Descrição", igual ao desktop, para o desktop e os relatórios dele continuarem lendo).

## 3. O que a etapa 1 entregou (banco e API)

### Banco — `scripts_banco/script_ocoren.sql` (+ `versao_sax/script_ocoren.sql`, ainda não gravado na `versao_script_sax`; próxima livre 4.3.4.4)

- `principal.arquivo_ocoren` — arquivo importado (hash SHA-256 único, layout, intercâmbio, transportadora, contagens, erros por linha em JSON, usuário, data).
- `principal.ocorrencia_entrega` — uma linha por 342/542 (emissor, série, número, código, data/hora, observação, texto, conhecimento/redespacho, empresa, nota e pedido casados ou NULL, situação `A`/`N`/`M`/`E`, rastreio e histórico gravados). Único `(CNPJ_EMISSOR, SERIE, NUMERO_NF, CODIGO, DATA_HORA)`; índices em arquivo, nota, pedido, data, situação e (filial, número). Sem FK com nota/empresa/transportadora (o desktop grava 0).
- `principal.ocorrencia_entrega_codigo` — configurador (efeito, avisar vendedor, colaboradores, grupos).
- Índice `IDX_HCR_DATA_ARQUIVO` em `historico_codigo_rastreamento(DATA_HORA_ARQUIVO)`.
- Permissão 486: .01 Acessar (existente = importar; configurar os códigos passou para a .05 na etapa 2), **.02 Consultar ocorrências, .03 Vincular/reprocessar, .04 Relatórios** (banco e `newsax/Resources/Permissoes/PERMISSOES.xml`; o `VENDAS-TREEVIEW.TRV` já tinha o 486 em Compra > Arquivos Transportadora).

### API — `/ocorrencias_entrega` (`routes/vendas/ocorrencia_entrega.js`, `controllers/vendas/ocorrencia_entrega*.js`, `services/vendas/ocoren/`)

| Rota | Permissão | O que faz |
|---|---|---|
| `POST /previa` | 486.01 | `{ nome, conteudo (base64) }` → resumo, linhas (nota achada, efeito, situação), erros por linha, se já foi importado. Não grava. |
| `POST /importar` | 486.01 | Uma transação por arquivo: grava arquivo e ocorrências, aplica o efeito, histórico, pendências das integrações; depois auditoria, log do desktop ("ARQUIVO OCORREN PROCESSADO COM SUCESSO") e avisos. 409 se o arquivo já foi importado; 422 sem ocorrência válida. |
| `GET /` | 486.02 (+ .04 com `limit=-1`) | Listagem com filtros, `ultima_por_nota`, `avancado`, `colunas`, `somente_total`. |
| `GET /filtros` | 486.02 | Catálogo do filtro avançado (`CAMPOS`), atalhos e opções. |
| `GET /arquivos` | 486.02 | Arquivos importados com as contagens e os erros. |
| `GET /:id` | 486.02 | A ocorrência e a linha do tempo da nota (todo o histórico do rastreio, de qualquer origem). 404 se de empresa não liberada. |
| `POST /:id/vincular` | 486.03 | `{ nota }`: vincula a pendente e aplica. 409 já vinculada; 422 nota de outro número/cancelada/de terceiros/outra empresa; 404 empresa não liberada. |
| `POST /reprocessar` | 486.03 | `{ ids }`: casa de novo as pendentes. Cada uma que continua pendente volta identificada pela nota/série do arquivo e pela ocorrência (`nota`, `codigo`, `descricao`), não pelo código interno. |
| `GET /codigos` | 486.02, .01 ou .05 | Configurador: todos os códigos com efeito e avisos. |
| `PUT /codigos/:codigo` | 486.05 (etapa 2; era 486.01) | Grava efeito e avisos; 422 com todos os problemas; auditoria. |
| `GET /relatorio` | 486.04 | Dados dos dois relatórios do desktop (`formato=entregas|agrupado`), a partir do histórico do rastreio, com LEFT JOIN, data final até 23:59:59, banco da empresa e filiais liberadas. |

Regras de casamento: empresa pelo CNPJ do emissor (só dígitos); nota **própria** (`series.ORIGEM = 'P'`), **não
cancelada**, mesma empresa, número e série fiscal (série numérica comparada como número; vazia aceita qualquer). Uma →
`A`; nenhuma → `N`; várias → `M`; CNPJ que não é de empresa → `E`. Empresa não liberada ao usuário → a linha não é gravada.
Ocorrência repetida (mesma chave em qualquer arquivo, ou já no histórico do rastreio — gravada pelo desktop) não é aplicada de novo.
Transportadora do arquivo diferente da nota → só aviso na linha (pode ser redespacho).

Integrações (como o desktop, quando a coleta ou a entrega muda, integração ativa e `ATUALIZAR_PEDIDO_OCORREN = 'S'` na
empresa da nota, pedido daquela loja): AnyMarket (`RASTREIO_TRANSPORTADORA`, prioridade 20), Plug4Market (rastreio 12 e
entregue 13, este só com entrega), VTEX (15 e 16), Magento 2 (`RASTREIO_TRANSPORTADORA_ENTREGUE`, 14 — a fila da web já processa).

Filtro avançado e colunas registrados em `TELAS` de `controllers/geral/filtro_salvo.js` e `grid_preferencia.js` com a chave
`ocorrencias_entrega`. Auditoria (`utils/auditoria.js`): `arquivo_ocoren` (I), `codigo_rastreamento` (I/A, antes/depois),
`ocorrencia_entrega` (vínculo/reprocessamento) e `ocorrencia_entrega_codigo`; as quatro em `UserLog::CADASTROS` do front.

Parâmetros do desktop: a rotina não lê nenhum `ZCAD_PARA*`/`ZCAD_EMPR*` (só as flags `ATUALIZAR_PEDIDO_OCORREN` das tabelas
de cada integração, que não pertencem a `principal.parametros`/`principal.empresas`); nada entrou em `utils/parametros_catalogo.js`.
O parâmetro "avisar o vendedor" proposto na decisão 13 virou o configurador (resposta 6).

### Testes e demo

- `test/vendas/ocoren_leitor.test.js` (3.1, 5.0, detecção, erro por linha, latin1/UTF-8, efeitos padrão) e
  `test/vendas/ocorrencia_entrega.test.js` (403 de cada função, 422, 409, 404 de filial, auditoria, regras de efeito,
  repetidas, pendentes, integrações, avisos, relatório). Arquivo fictício em `test/vendas/fixtures/ocoren_31_ficticio.txt`
  (CNPJs de exemplo, notas e nomes inventados).
- `demo/dados/ocorrencias_entrega.js`: configurador (21 avisa o vendedor; 80 problema avisa o vendedor e o supervisor) e dois
  arquivos 3.1 fictícios montados com notas do demo e importados pela API (aplicadas, pendentes `N` e `E`, linha inválida).

## 4. Etapa 2 (22/11/2026): ajustes aprovados e a tela

Decisões aprovadas pelo usuário:

1. Função própria **486.05 Configurar ocorrências**: `PUT /codigos/:codigo` exige a .05; `GET /codigos` vale com .01, .02 ou .05
   (script SQL, versão do desktop, `permissoes_grupos()` do front e `PERMISSOES.xml`, 5ª linha da chave 486).
2. Aviso ao vendedor **ligado por padrão** nos códigos de problema (recusa, avaria, extravio...), no padrão da API.
3. Código **24** (mercadoria reentregue ao cliente destino) passa a **marcar a entrega**.
4. Ocorrência de CNPJ que não é empresa do sistema (situação E, `FILIAL` nula) continua visível só para supervisor e
   acesso restrito (`filiais.condicao` exclui a linha para os demais).
5. **105** (5.0) continua marcando a entrega.

Ajustes na API: `GET /codigos` (e a resposta do PUT) traz `avisar_usuarios_detalhe`/`avisar_grupos_detalhe` com os nomes;
colaboradores, grupos, nota do vínculo e transportadora dos filtros aceitam o código como as buscas devolvem (COD_HASHED).

Tela (front `saxweb3.0`): Vendas > **Ocorrências de entrega** (`sales/delivery_occurrences`, `App\Controllers\Sales\Delivery_occurrences`,
`public/dist/js/sales/delivery_occurrences/`), menu lateral de Vendas logo abaixo de Expedição (no desktop fica em
Compra > Arquivos Transportadora). Abre com 486.01 ou 486.02 (sem a .02 a grid mostra o aviso da API). Filtros na tela
(busca, período — padrão 30 dias —, transportadora pela busca compartilhada de fornecedores, situação e "só a última" em
segmentos, efeito), filtro avançado, colunas, grid com seleção e "Reprocessar selecionadas", prévia com a linha do tempo da
nota, "Mais ações" (abrir nota/pedido, ocorrências da nota/do arquivo, vincular, procurar a nota de novo), importação com
prévia por arquivo (um ou mais .txt), arquivos importados com os erros por linha, configurador dos códigos e os dois
relatórios do desktop em PDF (`relatorio/entregas|agrupado`). Buscas compartilhadas novas: `helpers/buscas/nota.js` (GET
/faturamentos) e `helpers/buscas/grupo_usuario.js`.

## 5. Pendências

- Etapa 3: prévia da nota com a linha do tempo, "Vincular nota" com a busca de notas, ocorrências na prévia de Faturamentos e
  no pedido. A decisão 16 (rota antiga `POST /expedicao/nf/:id`) **foi feita** — seção 6.
- Flag `ATUALIZAR_PEDIDO_OCORREN` nas telas de integração da web (decisão 8; hoje só no desktop).
- Gravar `versao_sax/script_ocoren.sql` na `versao_script_sax` com autorização: a 4.3.4.4 ficou para o painel de projetos, usar a próxima livre.
- Post da wiki `saxweb-ocorrencias-de-entrega` e marcação no artefato "Refatoração SAX Web" (depois do commit e do envio).
- Medir o `mega_*` no 241 (volume do histórico, rastreios por nota, notas repetidas por número) com VPN.
- Futuro (decisão 17): captura automática do arquivo pelo e-mail, CONEMB/DOCCOB/NOTFIS, lançamento manual de ocorrência.

## 6. Decisão 16 (22/11/2026): `POST /expedicao/nf/:id` pela rotina única

A rota antiga (D10 do levantamento) tinha lógica própria em `services/vendas/expedicao.js` `nf_entregue`: sem permissão, sem
filial e sem histórico; nota sem rastreio ganhava um com coleta, previsão e entrega = hoje; nota que já tinha rastreio caía
num `Model.update` sem `where`, que lançava erro fora de `try` (a requisição ficava sem resposta). Nenhum chamador foi achado
no front (`saxweb3.0`), no aplicativo, no SAX Separação nem nos módulos privados.

Agora `controllers/vendas/expedicao.js` `nf_entregue` só delega a `ocorrencia_entrega.marcarEntregue`, que chama
`importacao.registrarEntrega` (o `nf_entregue` do serviço de expedição foi removido):

- Registra a ocorrência **01 - Entrega realizada normalmente** com a data/hora atual pelo mesmo `aplicar` da importação:
  `DATA_ENTREGA` **só se vazia**, coleta não é tocada, previsão vazia <- previsão do pedido, código de rastreio vazio <- número
  da nota, `COD_ORCAMENTO` <- pedido da nota, histórico do rastreio (`ORIGEM_ACAO = API`, valor que a enum já tinha — o
  `aplicar` ganhou o parâmetro `origem`, padrão `ARQUIVO_OCORREN`), pendências das integrações e, depois do commit, auditoria
  (`codigo_rastreamento`, antes/depois) e avisos do configurador do código 01 (sem arquivo: o aviso aponta para o rastreio).
- O efeito é sempre **marca a entrega**, mesmo que o 01 esteja configurado com outro efeito (é o que a rota significa).
- Nota já entregue: nada é gravado (nem histórico repetido); a resposta traz `ja_entregue: true`.
- Não grava linha em `ocorrencia_entrega` (`ARQUIVO_ID` é obrigatório e não há arquivo): aparece na linha do tempo da nota,
  que lê todo o histórico do rastreio. Lançamento manual de ocorrência completo continua no futuro (decisão 17).

Contrato: entrada igual (`:id` = código da nota, sem corpo). Resposta: o rastreio com os mesmos campos de antes (`codigo`,
`cod_orcamento`, `cod_nf`, `cod_rastreio`, `data_coleta`, `data_previsao_entrega`, `data_entrega`, `data_cadastro`,
`observacoes`, `valor_declarado`) mais `message`, `ja_entregue`, `rastreamento_id`, `historico_id` e `integracoes`. O que mudou:

| Antes | Agora |
|---|---|
| Qualquer usuário logado | Exige **486.01** (403 com o caminho) — **a confirmar** se deve ser a .01 ou a .03 |
| Qualquer nota | Nota existente e de empresa liberada (404); própria e não cancelada (422) |
| Coleta e previsão = hoje ao criar o rastreio | Coleta fica vazia (`data_coleta: null`); previsão vem do pedido |
| Data vazia não ocorria (tudo = hoje) | Datas vazias voltam `null` |
| Nota com rastreio: erro sem resposta | Preenche a entrega se vazia, ou `ja_entregue: true` |

Testes: bloco "rota antiga POST /expedicao/nf/:id" em `test/vendas/ocorrencia_entrega.test.js` (403, 404, 422, criação,
rastreio existente, já entregue, contrato da resposta, integrações, avisos e auditoria).

## 7. Correções da revisão do post (22/11/2026)

- **Relatórios** (conferidos nos `.fr3` do desktop): o `relatorioOcorrenciasEntrega.fr3` agrupa por **nota** (linha da nota e,
  abaixo, as ocorrências dela; "Total de notas") e o `relatorioOcorrenciasAgrupado.fr3` agrupa por **ocorrência** (título do
  grupo, notas, "Total de registros ocorrência" e "Total geral de ocorrências"). A primeira versão da web desenhava os dois
  por ocorrência. Agora: `formato=entregas` devolve `notas` (cada uma com `ocorrencias`, da mais recente para a mais antiga) e
  `total_notas`; `formato=agrupado` devolve `grupos` (`ocorrencia`, `total`, `notas` = quantas notas diferentes, `linhas`).
  O PDF agrupado ganhou, além do que o desktop tem, um **resumo por ocorrência** no começo (notas, registros e % do total).
- **Série nos relatórios**: número fiscal (`series.SERIE`, "910001/1"), como a grid. O desktop imprimia o nome da série
  (`series.NOME`, "910001-NF").
- **Pendentes de vínculo nos relatórios**: o desktop não tem seção de pendentes (os dois leem só o histórico do rastreio, e
  sem nota não há rastreio). Mantido assim; a API devolve `pendentes` (quantas ocorrências de arquivo do mesmo período,
  empresa e transportadora estão sem nota) e o PDF avisa nos filtros e no rodapé, apontando o filtro Situação = Pendentes.
- **Série da ocorrência vinculada**: `serie` na listagem e na prévia é a da nota vinculada (sem nota, a do arquivo);
  `serie_arquivo` guarda a do arquivo e `serie_diferente` indica vínculo manual a nota de outra série (a prévia mostra
  "Série no arquivo"). O filtro avançado "Série da nota" segue a mesma regra. A coluna `ocorrencia_entrega.SERIE` não muda
  (faz parte da chave única da ocorrência).
- **Contagens do arquivo**: vincular e reprocessar refazem `QTD_APLICADAS` e `QTD_PENDENTES` do arquivo a partir das
  ocorrências dele, na mesma transação. Arquivos com vínculo feito antes desta correção acertam a contagem no próximo
  vínculo/reprocessamento de uma ocorrência deles (sem script de banco).
- **Grid**: a situação é só o selo (o motivo fica na dica do selo, na prévia e na coluna opcional "Aviso / motivo da
  pendência"); prioridade das colunas: ocorrência, nota, data/hora, situação, cliente, transportadora; quando nota,
  data/hora ou situação vão para o "+", a célula da ocorrência mostra essas informações numa linha a mais.
- Textos com singular e plural certos (API e tela) e rodapé da janela de importação limpo ao escolher outros arquivos.
