# Importação do arquivo OCOREN (ocorrências de entrega) — levantamento (22/11/2026)

> Pedido: "Faça o LEVANTAMENTO (sem implementar, sem alterar código nem banco) para trazer ao SAX Web a importação do
> arquivo OCOREN (EDI PROCEDA de ocorrências de entrega enviado pelas transportadoras)."

**Este documento só levanta e propõe.** As decisões da seção 7 foram **aprovadas em 22/11/2026**; as respostas às perguntas da seção 5 e o que a etapa 1 (banco e API) entregou estão em [decisoes.md](decisoes.md).

Fontes:
- Desktop `../newsax` (lido no ramo em uso `tarefa/separacao-trava`; os arquivos lidos não diferem do `develop`), ISO-8859-1.
- API `../api` e front `../saxweb3.0` (ramo `tarefa/trabalho-local`).
- Banco local `mysql56` (porta 3307), bases `engepad_*` e `demo_*`, **só leitura**. O 241 não foi consultado.

---

## 1. Resumo do desktop

| Peça | Arquivo | O que faz |
|---|---|---|
| Importação | `Forms And Units/_Shared/uFrmImportacaoArquivoOcorren.pas/.dfm` | Escolhe um `.txt` no disco (`TFilenameEdit`, dfm l. 289), mostra a prévia (ocorrências × notas) e "Processar Arquivo" grava |
| Leitor | `Forms And Units/_Shared/objetos/uArquivoOcorren.pas` | Lê **só o OCOREN 3.1** (constante `CON31`, l. 7), posições fixas, registros 000/340/341/342 |
| Códigos | `Forms And Units/_Shared/enumerados/uEnumOcorrenciaOcorren.pas` | Tabela PROCEDA 00–99 com a descrição (l. 246–345) |
| Rastreio da nota | `Forms And Units/VENDAS/entidades/uRastreioNotaFiscal.pas` | Grava `codigo_rastreamento` (insert/update, l. 225–310) |
| Histórico | `Forms And Units/_Shared/entidade/uHistoricoCodigoRastreamento.pas` | Grava `historico_codigo_rastreamento`; consulta de duplicidade (l. 96–115) |
| Origem | `Forms And Units/_Shared/enumerados/uEnumOrigemAcaoHistoricoRastreamento.pas` | `ARQUIVO_OCORREN` (l. 15) — mesma enum do banco |
| Relatório | `Forms And Units/_Shared/forms_relatorio/u_relatorioOcorrencias.pas/.dfm` + `RELATORIO/arquivos_de_relatorio/relatorioOcorrenciasEntrega.fr3` e `relatorioOcorrenciasAgrupado.fr3` | Filtros: empresa (só as liberadas, l. 64–66 do trecho de implementação), transportadora, período, "somente a última ocorrência", "exibir previsão", "agrupar por ocorrência" |
| Tela do rastreio | `Forms And Units/VENDAS/CodigoRastreamento.pas` (aberta por `ConsNF.pas` l. 7065, menu de contexto "Código de rastreamento...") | Edita coleta/previsão/entrega/observações e mostra o histórico (`queryHistorico`, l. 451) |
| Menu | `Forms And Units/u_menucompra.pas` l. 1119 (importação) e l. 1259 (relatório); `u_menucompra.dfm` l. 301–323 | **Compras > Arquivos Transportadora**: Importação OCORREN, CONEMB, DOCCOB, Geração NOTFIS, Relatório de Ocorrências, Cruzamento de Frete |
| Permissão | `u_menucompra.pas` l. 1121: `Cad.Permissao('486','01')` | `Resources/Permissoes/PERMISSOES.xml` (CP850) l. 2916: `<Chave Item="486">` "Arquivo OCORREN" com **uma função: 01 Acessar**. Árvore: `VENDAS-TREEVIEW.TRV` l. 122, grupo Compra > Arquivos Transportadora (com 694 NOTFIS, 466 CONEMB, 491 DOCCOB). O relatório de ocorrências **não confere permissão** |

### 1.1 Fluxo

1. **Origem do arquivo**: só **escolha manual de arquivo no disco** (filtro `*.txt`). Não há pasta monitorada, FTP nem e-mail.
2. **Leitura** (`uArquivoOcorren.lerArquivo`, l. 292): mínimo de 4 linhas; linha 1 = 000, linha 2 = 340, linha 3 = 341; da 4ª em diante só as que começam com `342` (as demais — 343, um segundo 341 etc. — são ignoradas).
3. **Prévia** (`editArquivoAfterDialog`, l. 268): para cada 342 — CNPJ do emissor da nota, data/hora, código, texto livre (sem texto, a descrição do código). A empresa (filial) é achada pelo CNPJ do emissor (`TEmpresa.CreateCNPJ`, l. 346); sem empresa: "FILIAL/EMITENTE NÃO ENCONTRADO". A nota é achada por **número + filial** (`TNotaFiscal.CreateNumeroNotaFiscal`, `uNotaFiscal.pas` l. 686: `select CODIGO from cad_nf where NUMERO_NF = :n and FILIAL = :f`, primeira linha que vier). Série, modelo, entrada/saída, cancelada e transportadora **não** entram. A busca pela transportadora (CNPJ do 341) existe mas está comentada (l. 370–394).
4. **Gravação** (`btnGravarClick`, l. 89), por ocorrência com nota encontrada:
   - **Duplicidade**: já existe histórico da mesma nota com o mesmo `DATA_HORA_ARQUIVO` e o mesmo `TIPO_ACAO` (texto "01 - Entrega Realizada Normalmente") → pula.
   - Lê (ou cria) o `codigo_rastreamento` da nota (o de maior `CODIGO`).
   - Código **67** → `DATA_COLETA` = data/hora da ocorrência (sempre sobrescreve).
   - Códigos **01, 02, 31 e 91** → `DATA_ENTREGA` = data/hora da ocorrência, **só se ainda estiver vazia**.
   - Grava `COD_NF`, `COD_ORCAMENTO` (pedido da nota); previsão vazia → previsão do pedido (`PREVISAO_ENTREGA` + hora); código de rastreio vazio → **número da nota**.
   - Se a coleta ou a entrega mudou: pendência de integração (`pendencias_integracao`) para **AnyMarket**, **Plug4Market**, **VTEX** (`RASTREIO_TRANSPORTADORA` e `..._ENTREGUE`) e **Magento 2** (`RASTREIO_TRANSPORTADORA_ENTREGUE`), cada uma só se a integração da empresa estiver ativa e com `ATUALIZAR_PEDIDO_OCORREN = 'S'` (colunas em `integracao_anymarket`, `integracao_plug4market`, `integracao_vtex`, `integracao_magento2`, `integracao_lojaintegrada`).
   - **Sempre** grava uma linha em `historico_codigo_rastreamento`: usuário, `DATA_HORA_ACAO` = agora, `DATA_HORA_ARQUIVO` = data/hora da ocorrência, `ORIGEM_ACAO` = `ARQUIVO_OCORREN`, `TIPO_ACAO` = `DESCRICAO` = descrição do código.
   - Fim: `CAD.Log('5', 'ARQUIVO OCORREN PROCESSADO COM SUCESSO: <arquivo>')` (tabela `log`).
5. **O que o desktop NÃO faz**: não muda a situação do pedido nem da nota, não avisa ninguém, não guarda o arquivo, o texto livre, o código de observação, o CNPJ da transportadora nem as ocorrências de notas não encontradas; não mexe em financeiro; não há comprovante de entrega.

### 1.2 Parâmetros

`grep ZCAD_(PARA|EMPR)` nos quatro arquivos (importação, leitor, relatório, rastreio): **nenhum**. Os únicos ajustes que mudam o efeito são as flags `ATUALIZAR_PEDIDO_OCORREN` de cada integração (nível empresa, telas de parâmetros de cada integração no desktop, ex.: `_Shared/integracoes/magento2/uFrmParametroMagento2.pas`). No SAX Web, a configuração do Magento 2 (`api/services/integracao/magento2/configuracao.js`, tela `param/integracoes/magento2`) **não lê essa coluna**.

### 1.3 Defeitos encontrados no desktop

| # | Defeito | Onde | Proposta |
|---|---|---|---|
| D1 | Nota casada só por número + filial, primeira linha: pega nota de entrada, de outra série ou cancelada. Na engepad, 3.836 pares (filial, número) se repetem (14.632 notas); só entre notas de cliente, 2.125. Com série própria modelo 55 + série fiscal + não cancelada, sobra **1** par | `uNotaFiscal.pas` l. 686 | Casar pela chave (quando o layout traz) ou por empresa + série fiscal + número em nota de saída própria não cancelada; ambígua fica pendente |
| D2 | Código **91 "Entrega Programada"** tratado como entregue | `uFrmImportacaoArquivoOcorren.pas` l. 139 | Entregue = 01, 02, 31 (perguntar sobre 24 "Mercadoria reentregue") |
| D3 | Coleta só pelo **67 "Fins estatísticos"** (uso combinado com alguma transportadora); 00 "Processo de transporte já iniciado" não conta | l. 134 | Coleta = 00 e 67 (configurável?) |
| D4 | `MAGENTO_ID` recebe o código da nota em todo `salvar` | `uRastreioNotaFiscal.pas` l. 284 | Web não mexe nessa coluna |
| D5 | Duplicidade comparada pelo **texto** da descrição; ao achar repetida faz `cds.Next; continue` dentro do laço das notas (pode pular/repetir registro) | l. 113–124 | Chave própria (nota + código + data/hora) e índice único |
| D6 | Sem transação: erro no meio deixa metade gravada | l. 101–250 | Uma transação por arquivo |
| D7 | Data/hora inválida numa linha aborta o arquivo inteiro (`StrToDate`) | `uArquivoOcorren.pas` l. 368 | Linha inválida vira erro da linha; as demais seguem |
| D8 | Só um 341 por arquivo; 343 (redespacho) ignorado; a transportadora do arquivo não é conferida com a da nota | `uArquivoOcorren.pas` l. 305–312 | Ler blocos 341 repetidos, guardar 343, avisar transportadora diferente |
| D9 | Relatórios: `JOIN` (não `LEFT`) com o marketplace intermediário e com o usuário — nota sem marketplace ou histórico com usuário 0 **somem**; data final sem espaço (`'yyyy-mm-dd' + '23:59:59'`) no de entregas; `tridalbike_principal` fixo na subconsulta do agrupado | `.fr3` (ScriptText) | Corrigir na exportação da web |
| D10 | Rota da API `POST /expedicao/nf/:id` (`services/vendas/expedicao.js` `nf_entregue`) marca entregue sem permissão, sem histórico e sem filial (não usada pelo front) | API | Passar a usar o mesmo serviço de efeitos |

---

## 2. Layout do arquivo

### 2.1 OCOREN 3.1 (o que o desktop lê) — 120 posições

| Reg. | Campo | Posição (desktop) | Observação |
|---|---|---|---|
| 000 | Remetente / destinatário | 4–38 / 39–73 | Nomes livres |
| 000 | Data DDMMAA / hora HHMM | 74–79 / 80–83 | |
| 000 | Identificação do intercâmbio | 84–95 | ex.: `OCO` + DDMM + HHMM + seq. |
| 340 | Identificação do documento | 4–17 | ex.: `OCORR` + DDMMHHMM + seq. |
| 341 | CNPJ da transportadora | 4–17 | |
| 341 | Razão social | 18–57 | |
| 342 | CNPJ do emissor da nota | 4–17 | Nossa empresa (filial) |
| 342 | Série da nota | 18–20 | |
| 342 | Número da nota | 21–28 | 8 dígitos (nota acima de 99.999.999 não cabe) |
| 342 | Código da ocorrência | 29–30 | Tabela PROCEDA 00–99 |
| 342 | Data DDMMAAAA / hora HHMM | 31–38 / 39–42 | |
| 342 | Código de observação | 43–44 | Lido e descartado (01 devolução/recusa total, 02 parcial, 03 aceite por acordo — a confirmar no manual) |
| 342 | Texto livre | 45–114 | Mostrado na prévia, não gravado |
| 343 | Redespacho / CTRC (opcional) | — | Ignorado pelo desktop |

### 2.2 Outros layouts

- **OCOREN 3.0**: mesmo registro 342 do 3.1 na prática; a confirmar com arquivo real.
- **OCOREN 5.0** (registros 000/540/541/542/543.../549, 250 posições): não lido pelo desktop. Traz mais campos (recebedor, redespacho e, em várias versões das transportadoras, a chave da NF-e/CT-e). **Posições a confirmar no manual PROCEDA 5.0 e num arquivo real** — não temos o manual em `api/docs/manuais/`.
- Arquivo vem em texto ANSI (latin1), uma linha por registro (CRLF).

---

## 3. O que já existe no SAX Web / API

| Item | Onde | Uso para o OCOREN |
|---|---|---|
| Tabelas `codigo_rastreamento` e `historico_codigo_rastreamento` | models `api/models/vendas/codigo_rastreamento.js` e `api/models/geral/rastreamento.js` (este com `primaryKey: true` em quase todos os campos — defeito) | Reaproveitar as tabelas; ler/gravar por SQL num serviço único novo |
| `GET /rastreamento` | `api/controllers/geral/rastreamento.js` | CRUD antigo sem permissão nem filial; não reaproveitar |
| Controle de Pedidos | `saxweb3.0/public/dist/js/general/order_control/index.js` l. 106–150 (dados de `services/vendas/pedidos.js` l. 1077/1403) | Coluna "Em trânsito" (coleta preenchida) e "Entregue" (entrega preenchida): **o OCOREN alimenta direto** |
| Expedição | `api/services/vendas/expedicao.js` `nf_entregue` (rota `POST /expedicao/nf/:id`) | Ver D10 |
| Magento 2 — retorno | `api/services/integracao/magento2/retorno.js` (`processarEntregue`, `processarRastreio`) e `fila.js` | Já processa `RASTREIO_TRANSPORTADORA(_ENTREGUE)` da `pendencias_integracao`; basta enfileirar |
| Faturamentos (listagem com prévia e Mais ações) | `saxweb3.0/public/dist/js/financial/billings/utils/{detalhe,acoes}.js` | Mostrar rastreio/ocorrências na prévia da nota e ação "Ocorrências de entrega" |
| Molde de importação por arquivo | Conciliação marketplace: `public/dist/js/financial/marketplace_reconciliation/utils/acoes.js` (`FileReader.readAsDataURL` → `api_requisicao`), `api/controllers/financeiro/conciliacao_marketplace_conciliacao.js` `importar` (base64, limite de tamanho, hash do arquivo "já importado", 409/422, auditoria) | Copiar o molde (upload na tela → base64 → API) |
| Leitor de posições fixas | `api/services/financeiro/remessa_pagamento/cnab240_sicredi.js` (`lerRetorno`, tabela `OCORRENCIAS`) | Mesmo estilo de leitor + tabela de códigos |
| Notificações / segundo plano | `api/utils/notificacao.js` (avisoslog), `Notificacoes::exportar` | Aviso ao vendedor e exportação > 1.000 |
| Auditoria, filiais | `api/utils/auditoria.js`, `api/utils/filiais_usuario.js` | Obrigatórios |
| Ocorrências da separação / de fornecedor | `sales/separation_occurrences`, `purchase/supplier_occurrences` | Moldes de listagem; **não confundir** com ocorrência de entrega |
| FTP / e-mail | `package.json` não tem `basic-ftp`, `ssh2-sftp-client` nem `imapflow`; tem `node-cron` | Captura automática exigiria biblioteca nova |

Não há nada de OCOREN, CONEMB, DOCCOB ou NOTFIS na API nem no front (`grep -i "ocoren|ocorren"` só acha ocorrências de separação/fornecedor).

---

## 4. Revisão do banco (engepad local, só leitura)

### 4.1 `${DB_PREFIX}_principal.codigo_rastreamento`

| Item | Situação | Proposta |
|---|---|---|
| Chave primária | `CODIGO` auto | ok |
| Unicidade | `UNIQUE (COD_ORCAMENTO, COD_NF, COD_RASTREIO)` | O desktop usa o de maior `CODIGO` por nota; a web faz o mesmo e nunca cria um segundo para a mesma nota |
| Índices | `COD_NF`, `COD_ORCAMENTO` | ok para o casamento |
| Datas | `datetime NOT NULL DEFAULT '0000-00-00 00:00:00'` (coleta, previsão, entrega) | Tratar `0000-00-00` como vazio (o Controle de Pedidos já faz) |
| `OBSERVACOES` | `blob NOT NULL` sem padrão | O insert precisa mandar `''` |
| Charset | latin1 | Texto livre convertido |
| Volume / órfãos | **0 linhas** na engepad e no demo locais | Medir numa base com uso real (com autorização) antes do script |

### 4.2 `${DB_PREFIX}_principal.historico_codigo_rastreamento`

| Item | Situação | Proposta |
|---|---|---|
| Chave estrangeira | `CODIGO_RASTREAMENTO_ID → codigo_rastreamento.CODIGO ON DELETE CASCADE` | Mantida (apagar o rastreio apaga o histórico) |
| Índices | só `CODIGO_RASTREAMENTO_ID` | Criar índice em `DATA_HORA_ARQUIVO` (filtro por período do relatório) |
| `ORIGEM_ACAO` | enum já tem `ARQUIVO_OCORREN` e `ARQUIVO_CONEMB` | ok |
| `TIPO_ACAO` / `DESCRICAO` | `text`; o desktop grava a descrição do código nos dois | A web grava igual (para o desktop e os `.fr3` continuarem lendo) |
| `USUARIO_ID` | `NOT NULL DEFAULT 0` | Usuário do login |
| Volume | 0 linhas locais | — |

### 4.3 Tabelas de casamento

| Tabela | Achado |
|---|---|
| `cad_nf` (30.413 notas) | `NUMERO_NF bigint`, `SERIE` = código interno da série (→ `series.CODIGO` por filial), `CHAVE_NFE char(44)` com índice, `CANCELADA`, `TRANSPORTADORA`, `PEDIDO` indexados. Notas de entrada e de saída na mesma tabela; a origem vem de `series.ORIGEM` (P própria, T terceiros). Notas próprias modelo 55 autorizadas: 3.708, todas com chave de 44 dígitos. Transportadora preenchida em 773 notas de cliente, **0 órfãs** |
| `series` | `SERIE char(3)` (série fiscal), `ORIGEM`, `MODELO` |
| `empresas` | `CNPJ varchar(20)` **gravado com máscara** (2 empresas, 2 formatados): comparar só os dígitos |
| `cad_forn` | 40 transportadoras usadas, todas com CNPJ formatado; 2 CNPJs repetidos no cadastro todo (comparação da transportadora do arquivo deve tolerar repetido) |
| `pendencias_integracao` | `UNIQUE (OBJETO, ID_OBJETO, EMPRESA_ID, VALOR, tabela_preco_id, API)`, enum já tem `RASTREIO_TRANSPORTADORA(_ENTREGUE)` |

### 4.4 Front × API

Não se aplica ainda (não há tela). O que o desktop grava e a web precisa gravar igual: `codigo_rastreamento` (`COD_NF`, `COD_ORCAMENTO`, `COD_RASTREIO`, `DATA_COLETA`, `DATA_ENTREGA`, `DATA_PREVISAO_ENTREGA`, `DATA_CADASTRO`) e `historico_codigo_rastreamento` (`ORIGEM_ACAO = 'ARQUIVO_OCORREN'`, `TIPO_ACAO`/`DESCRICAO` com o texto do desktop, `DATA_HORA_ARQUIVO` = data/hora da ocorrência).

### 4.5 Estrutura nova proposta (script `api/scripts_banco/script_ocoren.sql`, a aprovar)

- `${DB_PREFIX}_principal.arquivo_ocoren`: `ID`, `NOME_ARQUIVO`, `HASH` (único: mesmo arquivo não entra duas vezes), `LAYOUT` (`3.1`/`5.0`), `TRANSPORTADORA_CNPJ`, `TRANSPORTADORA_ID` (sem FK), `TRANSPORTADORA_NOME`, `DATA_ARQUIVO`, `QTD_LINHAS`, `QTD_APLICADAS`, `QTD_REPETIDAS`, `QTD_PENDENTES`, `USUARIO_ID`, `IMPORTADO_EM`.
- `${DB_PREFIX}_principal.ocorrencia_entrega` (uma linha por 342): `ID`, `ARQUIVO_ID` (FK cascade), `LINHA`, `FILIAL` (NULL se o CNPJ não for de empresa), `CNPJ_EMISSOR`, `SERIE`, `NUMERO_NF`, `CHAVE_NFE`, `NOTA_ID` (NULL enquanto não casar), `PEDIDO_ID`, `CODIGO` char(3), `CODIGO_OBSERVACAO`, `TEXTO_LIVRE`, `DATA_HORA`, `SITUACAO` (`A` aplicada, `R` repetida, `N` nota não encontrada, `M` mais de uma nota, `E` empresa não encontrada, `X` linha inválida), `HISTORICO_ID`, `REDESPACHO_*` (343); índices `(NOTA_ID)`, `(DATA_HORA)`, `(SITUACAO)`, `(FILIAL, NUMERO_NF)` e único `(CNPJ_EMISSOR, SERIE, NUMERO_NF, CODIGO, DATA_HORA)` para a duplicidade entre arquivos.
- `historico_codigo_rastreamento`: índice `IDX_HCR_DATA_ARQUIVO (DATA_HORA_ARQUIVO)`.
- Permissões (seção 7, item 11) e versão do script do desktop (`saxweb-ia/registro/versoes_script.md`).
- Impacto no desktop: só tabelas novas e um índice; nada muda no que ele lê ou grava.

---

## 5. Perguntas ao usuário

1. Quais clientes usam hoje a importação OCOREN no desktop, e com quais transportadoras? (Para medir volume e órfãos na base deles, com autorização.)
2. Pode mandar **um ou mais arquivos reais anonimizados** (3.1 e, se houver, 5.0) e o manual/layout que a transportadora enviou? Sem isso o 5.0 fica fora.
3. As transportadoras mandam o arquivo por **e-mail, FTP/SFTP próprio, portal** (o usuário baixa) ou EDI por API (SSW, Intelipost...)?
4. O código **67** é mesmo usado como "coletado" por alguma transportadora? O **00** deve contar como coleta?
5. O **91 "Entrega programada"** marcava entregue de propósito em algum cliente?
6. Quem deve ser avisado de ocorrência com problema (recusa, avaria, extravio, endereço não localizado...): o vendedor do pedido, um grupo de usuários, os dois?
7. Ocorrência de devolução/recusa deve **mudar algo no pedido** (ex.: marcar no Controle de Pedidos) ou só informar?
8. Os relatórios do desktop (por nota e agrupado por ocorrência) são usados como estão, ou basta a exportação da listagem?

---

## 6. Etapas propostas

1. **Banco e API**: script (tabelas, índice, permissões), leitor 3.1 (e 5.0 se houver manual e arquivo), tabela de códigos com efeito, casamento, `POST /ocorrencias_entrega/previa` e `POST /ocorrencias_entrega/importar` (transação, efeitos, integrações, auditoria, filiais), listagem com `COLUNAS`/`CAMPOS`, testes jest (leitor com arquivo fictício, casamento, duplicidade, 403/404 filial/422/409).
2. **Tela**: listagem "Ocorrências de entrega" no padrão (filtros, colunas, filtro avançado, seleção, exportação XLSX/CSV/PDF com o relatório por nota e o agrupado), modal "Importar arquivo OCOREN" com prévia, menu e permissões, `tests/telas/rotas.js`.
3. **Prévia e Mais ações**: prévia da nota com a linha do tempo, vincular pendente a uma nota, reprocessar pendentes, abrir nota/pedido; ocorrências na prévia de Faturamentos e no pedido.
4. **Avisos e parâmetros**: notificação no sino, parâmetros da empresa no catálogo, flag `ATUALIZAR_PEDIDO_OCORREN` na tela do Magento 2 da web; ambiente demo, post da wiki, artefato.
5. **Depois** (fora desta entrega): captura automática (FTP/e-mail), OCOREN 5.0 se não vier na etapa 1, CONEMB/DOCCOB/NOTFIS, lançamento manual de ocorrência.

---

## 7. Decisões (aprovadas em 22/11/2026 — ver [decisoes.md](decisoes.md))

Ver a lista numerada na resposta do levantamento (mesmo conteúdo):

1. **Menu** — desktop: Compras > Arquivos Transportadora. Proposta: **Vendas > Ocorrências de entrega** (ao lado de Expedição/Controle de Pedidos), com o botão "Importar arquivo OCOREN" no cabeçalho da listagem; (b) manter em Compras; (c) nos dois.
2. **Origem do arquivo** — desktop: só arquivo do disco. Proposta: **upload na tela** (um ou vários `.txt` de uma vez, até 5 MB cada) na etapa 1; FTP/e-mail automático depois, se a pergunta 3 indicar.
3. **Layouts** — Proposta: **3.1 (e 3.0)** com detecção automática pelo 2º registro (340); **5.0 só com manual + arquivo real**; registros desconhecidos ignorados e contados; vários blocos 341 por arquivo; 343 guardado.
4. **Casamento com a nota** — Proposta: CNPJ do emissor (só dígitos) → empresa; nota de **saída própria** (`series.ORIGEM = 'P'`) **não cancelada**, mesma **série fiscal** e **número**; chave NF-e quando o layout trouxer; transportadora do arquivo diferente da nota só gera aviso (pode ser redespacho). Mais de uma nota → "Mais de uma nota" (pendente); nenhuma → "Nota não encontrada" (pendente), ambas com "Vincular nota" e "Reprocessar".
5. **Prévia antes de gravar** — Proposta: como o desktop, a tela mostra a prévia (linha × nota encontrada × efeito × situação) e só grava ao confirmar; uma transação por arquivo; mesmo arquivo (hash) → "já importado".
6. **Duplicidade** — Proposta: chave (CNPJ emissor, série, número, código, data/hora); repetida não grava de novo, aparece como "Repetida" no resumo.
7. **Efeitos** — Proposta: entregue = **01, 02, 31** (91 deixa de marcar; perguntar 24); coleta = **00 e 67**; entrega só preenche se vazia (como o desktop); coleta sobrescreve (como o desktop) ou só se vazia (recomendo só se vazia); previsão vazia ← previsão do pedido; código de rastreio vazio ← número da nota; histórico sempre (`ARQUIVO_OCORREN`, texto do desktop). Sem mudança de situação do pedido/nota e sem financeiro.
8. **Integrações** — Proposta: mesmas pendências do desktop (AnyMarket, Plug4Market, VTEX, Magento 2) quando coleta/entrega mudar e a flag `ATUALIZAR_PEDIDO_OCORREN` da integração da empresa estiver S; a fila do Magento 2 da web já processa; incluir a flag na tela do Magento 2 da web.
9. **Tela de consulta** — Proposta: listagem por ocorrência (segmento "Última por nota / Todas"), filtros período, empresa, transportadora, cliente, efeito (entrega/coleta/problema/informativo), situação do casamento, arquivo; colunas escolhidas (data/hora, código e descrição, nota/série, empresa, cliente, pedido, transportadora, previsão, entrega, texto livre, origem, arquivo, usuário); filtro avançado; seleção múltipla; prévia da nota com a linha do tempo de todas as ocorrências; Mais ações (abrir nota, abrir pedido, vincular nota, reprocessar); exportação XLSX/CSV e PDF nos dois formatos do desktop (por nota e agrupado por ocorrência), corrigindo D9. Aba ou filtro "Arquivos importados" com o resumo de cada arquivo.
10. **Notificações** — Proposta: ao importar, resumo na tela (sem sino); ocorrência de **problema** (lista fechada de códigos) avisa o **vendedor do pedido** pelo sino, ligado por parâmetro da empresa; importação síncrona (arquivos são pequenos), exportação > 1.000 em segundo plano pelo padrão.
11. **Permissões** — (a) **reaproveitar a 486 "Arquivo OCORREN"**: manter .01 = importar (quem já importa no desktop continua) e acrescentar .02 Consultar ocorrências, .03 Vincular/reprocessar pendentes, .04 Relatórios (precisa do `PERMISSOES.xml`/TRV); (b) **1042 "Ocorrências de entrega"** (01 Consultar, 02 Vincular/reprocessar, 05 Relatórios) e a 486.01 só para importar. Recomendo (a). Na API, 403 com o caminho; no front, nada oculto.
12. **Filiais** — Proposta: listagem, prévia, exportação e importação só das empresas liberadas (`filiais.condicao(req, 'oe.FILIAL')`); linhas de empresa não liberada não são gravadas e aparecem no resumo; nota de empresa não liberada → 404.
13. **Parâmetros** — desktop: nenhum `ZCAD_*`. Proposta: no catálogo (nível empresa, assunto "Ocorrências de entrega"): "Avisar o vendedor nas ocorrências com problema" (S/N) e, se a pergunta 4 pedir, "Códigos que marcam coleta"; as flags `ATUALIZAR_PEDIDO_OCORREN` ficam nas telas das integrações.
14. **Auditoria** — Proposta: `auditoria.registrar` na importação (tabela `arquivo_ocoren`) e em cada alteração de coleta/entrega/previsão (`codigo_rastreamento`, antes/depois), vínculo manual e reprocessamento; `UserLog::CADASTROS`; `CAD.Log` equivalente na tabela `log`.
15. **Script de banco** — Proposta: `script_ocoren.sql` com as duas tabelas novas, o índice do histórico e as permissões; versão do desktop reservada; sem FK nos vínculos com nota/empresa/transportadora (desktop grava 0).
16. **Rota antiga `nf_entregue` e `GET /rastreamento`** — Proposta: `nf_entregue` passa a usar o serviço de efeitos (permissão, filial, histórico); `/rastreamento` fica como está (fora do escopo).
17. **Fora desta entrega** — FTP/e-mail automático, OCOREN 5.0 sem manual, CONEMB/DOCCOB/NOTFIS, lançamento manual de ocorrência, comprovante/foto de entrega, efeitos financeiros, mudança de situação do pedido.
18. **Etapas** — as da seção 6.
