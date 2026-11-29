# Manifesto do Destinatário (MD-e) e Distribuição DF-e no SAX Web — levantamento

Data: 29/11/2026. Pedido: "trazer ao SAX Web o Manifesto do Destinatário (MD-e) / Distribuição DF-e que hoje existe no SAX desktop", com a escolha "direto na SEFAZ pela API Node" × "provedor" fundamentada em números.

Fontes: desktop `../newsax` (o ramo local é `tarefa/separacao-trava`, mas os arquivos do manifesto são **iguais ao `develop`**: `git diff develop` vazio); API e front no `origin/master` (api c318c77e, saxweb3.0 0489ecec); MySQL local `engepad_*`/`demo_*` e servidor 241, **só leitura** (sessão `READ ONLY`, só SELECT/SHOW); documentação pública da SEFAZ e dos provedores.

**Este documento só levanta e propõe.** Nada foi alterado: nem código, nem banco, nem desktop. Também não houve nenhuma chamada à SEFAZ.

---

## 1. Como o desktop faz

### 1.1 Telas, menu e permissões

| O quê | Onde (arquivo:linha) |
|---|---|
| Menu Vendas > "Manifestos NFe" abre `TFRM_ConsultaManifestoDestinatario`. A permissão conferida é **033.20** (Faturamento – Consultas > "Nota Fiscal Eletrônica (NF-e)", a 20ª função da chave 033 no `PERMISSOES.xml`). **Não há permissão própria do manifesto, nem uma por ação** (manifestar, faturar). | `u_menuvendas.pas:1609-1614` |
| Menu Vendas > "Consulta Manifestos CTe" abre `TFRM_ConsultaManifestoCTE`, com a permissão **485.01** ("Manifesto do Destinatário CTe" > Acessar, a única função). Fica no TRV na linha `485 - Manifesto do Destinatario CTe`. | `u_menuvendas.pas:1616-1621`, `VENDAS-TREEVIEW.TRV:138`, `PERMISSOES.xml` chave 485 |
| Tela de NF-e (1.879 linhas, ACBrNFe). Tem duas abas: **Manifestar** (botões Confirmar Operação, Ciência da Operação, Desconhecimento, Oper. Não Realizada com justificativa, Visualizar DANFE, Importar XML e Exportar para Excel) e **Faturar** ("Faturar Selecionados" e Imprimir as inconsistências). Os filtros são empresa, período de emissão, situação da NF-e, situação do manifesto, texto, ordem e "Somente faturadas". | `forms_consulta/u_consultaManifestoDestinatario.pas/.dfm` (`.dfm`: 307-756, 855-1193) |
| PopupMenu: "Consulta situação manifesto.." **está invisível e sem ação**. Sobra "Manifestar Confirmação...", que faz o mesmo que o botão Confirmar. | `.dfm:1778-1791` |
| Imprimir: relatórios de `relatorio_formularios` (FastReport) e `relatorioInconsistenciasNotas.fr3`, que lista os erros do faturamento e os produtos não cadastrados | `.pas:662-690`, `1274-1321`, `1392-1407` |
| Tela de CT-e (1.446 linhas, ACBrCTe). Abas Manifestar (só **um** botão, "Manifestar", com justificativa), Importar XML e Faturar (frete de entrada). | `forms_consulta/u_consultaManifestoCTE.pas/.dfm` |
| A tela da nota (NF.pas) também chama o manifesto: o botão "Importar do Manifesto do Destinatário" abre a consulta no modo de seleção (`ConsultaXML`) e segue para a importação normal do XML (`btnImportarXmlClick`) | `VENDAS/NF.pas:55427-55447` → `NF.pas:55441` em diante, cerca de 2.200 linhas |
| História: a tela antiga `DESCONTINUADOS/VENDAS/ManifestoDestinatario.pas` (1.585 linhas) já usava `DistribuicaoDFePorChaveNFe` e foi substituída. Os chamados de 2024–2026 no `git log` tratam de erros na importação, na exportação para o Excel, na rotina automática (46515, 09/2024) e nos botões de ciência (52073, 10/2026). | `git log` |

### 1.2 Certificado, ambiente e parâmetros

- **Não há `ZCAD_PARA*` nem `ZCAD_EMPR*`.** Tudo vem de `param_nfe` (`ZCAD_NFE`), de `param_cte` (`ZCAD_CTE`) e de `empresas` (`ZCAD_FILIAL`: ESTADO e CNPJ), por filial.
- Os campos de `param_nfe` usados são:
  - `CERTIFICADO`: **número de série** no repositório do Windows;
  - `AMBIENTE`, `LOCAL_SCHEMAS`;
  - `ULTIMO_NSU_NFE`, `MAX_NSU_NFE`, `DATA_ULTIMA_CONSULTA_NSU_NFE`, `DATA_BLOQUEIO_NSU_NFE`;
  - `CAMINHO_CERTIFICADO`: o .pfx usado para **reinstalar** o certificado no Windows;
  - `CAMINHO_CERTIFICADO_SERVICO_NFE` + `SENHA_CERTIFICADO_SERVICO_NFE`: .pfx e senha **em texto puro**, usados só pelos serviços do Windows.
- `param_cte` guarda `ULTIMO_NSU_CTE` e `LOCAL_SCHEMAS_CTE`. O CT-e usa o certificado e o ambiente da NF-e.
- `GetCertificado` (`VENDAS/NFe.pas:1017-1094`) escolhe o certificado assim:
  - no serviço com o caminho preenchido, usa o arquivo PFX pelo OpenSSL;
  - nos demais casos, usa o `NumeroSerie` do Windows;
  - se falhar, executa o .pfx de `CAMINHO_CERTIFICADO` para reinstalá-lo.
- As telas do manifesto também fazem `try NumeroSerie := CERTIFICADO except SelecionarCertificado` (`.pas:371-376`, `941-956`). Ou seja: funcionam com A1 instalado **ou A3**.
- O banco não diz se o certificado é A1 ou A3 (ver 2.3).

### 1.3 Consulta (Distribuição DF-e) e controle de NSU

`_Shared/objetos/uManifestoDestinatarioUtils.pas`, usado pela tela (`.pas:408-422`) e pelo serviço:

1. **NSU por empresa** em `param_nfe` (uma linha por FILIAL). Ele grava:
   - `ULTIMO_NSU_NFE` (l. 23-36);
   - `MAX_NSU_NFE` (l. 38-51);
   - `DATA_BLOQUEIO_NSU_NFE`, só quando volta o cStat 656 ou o texto "consumo indevido" (l. 54-67 e 229-237);
   - `DATA_ULTIMA_CONSULTA_NSU_NFE` (l. 69-82 e 220).
2. **Espera** (`validaTempoConsulta`, l. 84-158):
   - depois de um 656, espera 60 min;
   - com `ultNSU < maxNSU`, só 2 min;
   - com `ultNSU = maxNSU`, **30 min** (a NT manda 60);
   - **na tela, o usuário pode responder "Sim" e consultar mesmo bloqueado**. Só fica registrado no log.
3. Chama `DistribuicaoDFePorUltNSU(cUF, CNPJ da filial, ultNSU)` (l. 228). Com cStat **138**, percorre `docZip` com os esquemas `resNFe`, `procNFe` e `procEventoNFe` (l. 255) e:
   - grava em `nfe_destinadas` o resumo: chave, emitente, IE, emissão, E/S, valor, situação A/D/C, NSU, `DATA_CONSULTA` = data de recebimento, protocolo e número (l. 260-351);
   - grava `XML` = '' para `resNFe` e o XML para os demais.
4. Com cStat **137** não faz nada além de gravar a data. Não marca a espera de 1 hora: ela sai da regra dos 30 minutos.
5. Se a chave já existe, só mostra uma mensagem. **Não atualiza** o resumo quando chega o `procNFe` nem o cancelamento (`procEventoNFe`).

### 1.4 Rotina automática no Windows

`ServiceIntegracao/uPrincipal.pas:922-1000` (`TimerConsultaManifestoNFe`):

- percorre **todas** as empresas (`select FILIAL from empresas`) e chama `consultarManifestoDestinatario(filial, nil, False)`;
- liga e desliga pelo `.ini` do serviço (`INTEGRACAO_CONSULTA_MANIFESTO_NFE`), com intervalo de **7.200 s** por padrão (`TEMPO_INTEGRACAO_CONSULTA_MANIFESTO_NFE`, l. 3948 e 3973). Essa configuração **não fica no banco**;
- só consulta NF-e, **não CT-e**;
- não manifesta.

O `ServiceAPI` (o "serviço do desktop usado pelo SAX Web", REST Dataware em `API_HOST`/`API_PORT`, eventos `/sax/...` em `uDmService.pas`) tem `transmitirNotaFiscal`, `imposto`, `faturarPedidoCompra` etc., mas **nenhum evento de manifesto ou de DF-e**.

### 1.5 Manifestação (eventos)

`EnviarManifesto` (`u_consultaManifestoDestinatario.pas:922-1119`) monta o evento com `cOrgao = 91` (Ambiente Nacional), lote 1:

| Operação | Evento enviado | O que grava em `SITUACAO_MANIFESTO` |
|---|---|---|
| 1 | 210200 Confirmação | 1, mostrada como "Confirmada" |
| 2 | 210210 Ciência | 2, mostrada como **"Desconhecida"** |
| 3 | 210220 Desconhecimento | 3, mostrada como **"Não Realizada"** |
| 4 | 210240 Operação não Realizada, justificativa livre (`mJustificativa`, sem conferir 15–255 caracteres) | 4, mostrada como **"Ciência"** |

O comentário da coluna e o `CASE` da tela (`.pas:1121-1135`) seguem a ordem 0 sem, 1 confirmada, 2 desconhecida, 3 não realizada, 4 ciência. A gravação usa o número da operação. **Por isso a situação exibida está errada para três dos quatro eventos.**

Tratamento do retorno:

- 135/136: grava `eve_manifesto`, atualiza `nfe_destinadas` e grava `xml_manifesto_nfe` com o XML do evento (l. 1063-1109).
- 573 (duplicidade da confirmação): trata como confirmada (l. 1017-1051).
- Rejeição da ciência: **incrementa `nSeqEvento` e repete sem limite** (`repeat … until`, l. 965-1011).
- A tela só manifesta notas com `SITUACAO_MANIFESTO = 0` (l. 1501) e, no grid, marca 1 sempre que dá certo (l. 1505-1509). Depois de uma ciência, não deixa confirmar.

### 1.6 Do resumo ao XML completo e à nota de entrada

1. **Importar XML** (`.pas:626-660`, `1339-1390`):
   - se a nota não foi confirmada, pergunta e envia a **Confirmação** (210200);
   - em seguida faz `DistribuicaoDFePorChaveNFe` (consChNFe) e grava o `procNFe` em `nfe_destinadas.XML`, com `IMPORTOU_XML = 'S'` e `SITUACAO_MANIFESTO = 1` fixo.
   - O fluxo é: **confirmação → download pela chave**. Não usa a ciência.
2. **Faturar Selecionados** (`.pas:424-619`):
   - envia a Confirmação a todos os que ainda não a têm (`VerificarManifestacaoAntesdeFaturar`, l. 1574-1618, que confere `eve_manifesto.EVENTO = 210200`);
   - baixa o XML que falta;
   - pede Empresa, Transação, Série (modelo 55), Plano financeiro, Item de serviço, Setor e Data de entrada (`uFrmDadosFaturamentoManifestoCTe`);
   - para cada nota:
     - procura o **fornecedor pelo CNPJ** (`TFornecedor.CreateCNPJ`). Se não acha, registra o erro e **não cadastra**; a importação pela tela da nota também exige o fornecedor (`NF.pas` ≈55919: "Cadastre o Cliente/Fornecedor e tente novamente");
     - roda `VerificarProdutosNovos` (`.pas:1620-1879`): grava o XML em `<pasta do exe>\nfe fornecedores\<chave>-nfe.xml` e procura cada `cProd` por, nesta ordem:
       1. `OUTRO_COD` ou código, quando o `cProd` tem letras ou símbolos;
       2. `for_prod.COD_PROD`;
       3. `NUM_FABRICANTE` pelo EAN válido;
       4. `NUM_ORIGINAL`;
       5. `OUTRO_COD`.
     - Se algum produto não é achado, a nota não é faturada e entra no relatório;
     - chama `TForm_NF.FaturarManifestoNFE` (`NF.pas:45384`): abre o form da nota escondido, importa o XML e "clica" em Gravar;
     - grava `nfe_destinadas.NOTA_FISCAL_CTE_ID` e `IMPORTOU_XML = 'S'`.
3. **CT-e** (`u_consultaManifestoCTE.pas`):
   - consulta por `DistribuicaoDFePorUltNSU` com `param_cte.ULTIMO_NSU_CTE` (l. 273-547), **sem nenhum controle de 656 ou de espera**;
   - grava `nfe_destinadas` com `TIPO_NFE = 'CTE'` (remetente, destinatário, expedidor, recebedor, ICMS) e os documentos do CT-e em `cte_destinadas_documentos`;
   - "Manifestar" envia `teManifDestOperNaoRealizada` com `cOrgao 91` (l. 853-979). Para CT-e, o evento do tomador é o **610110 – Prestação de serviço em desacordo**. **É preciso confirmar** qual código o ACBr gera com esse tipo: o fonte do ACBr não está no repositório;
   - "Faturar" lança o frete de entrada (`TForm_NF.FaturarManifestoCTE`, `NF.pas:45369`), com CFOP padrão (`param_cte.CFOP_CTE_PADRAO_ENTRADA`), vencimento do frete e CST.

### 1.7 Defeitos do desktop (não copiar)

1. A situação do manifesto aparece trocada para Ciência, Desconhecimento e Não realizada (1.5).
2. `eve_manifesto.ID` é PK **sem auto_increment** em 114 bases do 241, e há um índice **único** em `ID_NFE_DESTINADAS`. O segundo evento de qualquer nota (e, na maioria das bases, o segundo evento da base inteira) falha, e o erro é engolido (`try … except end`). Medição: em 23 das 26 bases com eventos há **1 linha só**.
3. `nfe_destinadas.CHAVE_NFE` é **único na tabela inteira**, não por empresa, e o `INSERT … ON DUPLICATE KEY UPDATE` reescreve o registro de outra filial. O desktop procura por chave + empresa e insere: duas filiais destinatárias da mesma nota ou do mesmo CT-e colidem.
4. Espera de 30 min no lugar de 60, 137 sem bloqueio, e o usuário pode "consultar mesmo assim" com o CNPJ bloqueado. Isso gera 656: houve **5 bloqueios** registrados nos últimos 90 dias, em 4 bases.
5. O cancelamento da NF-e (`procEventoNFe`) não atualiza `SITUACAO_NFE` e o `procNFe` não substitui o resumo. A chave repetida só gera aviso.
6. O CT-e não tem nenhum controle de NSU/656 e não é consultado pela rotina automática.
7. Repetição sem limite do evento de ciência.
8. A justificativa do 210240 não é conferida (15 a 255 caracteres; a SEFAZ rejeita com 595 sem ela).
9. Senha do .pfx do serviço em texto puro em `param_nfe.SENHA_CERTIFICADO_SERVICO_NFE`.
10. SQL montado por concatenação (filtro de texto, `ExibirDados`).
11. O fornecedor não é cadastrado a partir do XML: a nota falha e o usuário precisa cadastrá-lo antes.

## 2. Banco

### 2.1 Tabelas (`${DB_PREFIX}_principal`, latin1)

| Tabela | Chaves e índices | Problemas |
|---|---|---|
| `nfe_destinadas` (NF-e e CT-e, `TIPO_NFE` enum) | PK ID; **UNIQUE(CHAVE_NFE)** (em 1 base é só KEY); KEY(NOTA_FISCAL_CTE_ID) | Unicidade global (1.7 item 3); **sem índice** em (EMPRESA, TIPO_NFE, DATA_EMISSAO) nem em NSU; `NOTA_FISCAL_CTE_ID` sem FK (o desktop grava 0); `XML` longtext na mesma tabela da listagem |
| `eve_manifesto` | PK(ID) sem auto_increment (em algumas bases a PK inclui `ID_NFE_DESTINADAS`); UNIQUE(ID_NFE_DESTINADAS) | Só cabe 1 evento por nota (e, na prática, 1 por base); `DATA_EVENTO` é só data |
| `xml_manifesto_nfe` | só PK | Sem índice em `ID_NFE_DESTINADAS`; `XML_NFE` sempre vazio |
| `cte_destinadas_documentos` | FK → `nfe_destinadas(ID)` (ON DELETE padrão, RESTRICT) | Sem índice em CHAVE |
| `param_nfe` / `param_cte` | Uma linha por FILIAL | NSU e datas de bloqueio ficam aqui; senha do .pfx em texto puro |
| `integracao_qive` (77 bases) | FK empresa ON DELETE CASCADE | API_ID/API_KEY em texto puro (já lidas pela web) |

### 2.2 Medição: servidor 241, 122 bases `%_principal`

O desktop grava em `DATA_CONSULTA` a data de recebimento. As contagens abaixo usam essa data, e as de emissão dão praticamente os mesmos números. São só contagens, sem CNPJ, nome ou prefixo.

| Indicador | NF-e | CT-e |
|---|---|---|
| Bases com a tabela | 116 (2 com estrutura antiga) | — |
| Empresas que **já** usaram | 100 empresas em 66 bases (NF-e + CT-e) | — |
| Empresas com documento nos **últimos 12 meses** | **36 empresas em 26 bases** | **18 empresas em 13 bases** |
| Empresas com documento nos **últimos 90 dias** | **9 empresas em 6 bases** | **9 empresas em 5 bases** |
| Documentos em 12 meses | **10.981** (≈ 915/mês no total) | **51.035** (≈ 4.250/mês) |
| Documentos em 90 dias | 556 | 13.581 |
| Maior base em 12 meses | 2.709 documentos, pico de 407 no mês | — |
| Lançados como nota no SAX (12 meses) | **0** (só 34 desde sempre, em 4 bases; o último em 10/2024) | **31.964** (63% dos CT-e) |
| Manifestados em 12 meses | 3.496 (32%); 7.485 sem manifestação | — |
| Com XML completo (`nfeProc`) | 1.972 de 63.583 | quase todos (o CT-e vem completo) |
| Eventos gravados (`eve_manifesto`) | 15.664, mas em 23 de 26 bases só 1 linha (defeito 2) | — |
| Órfãos | 162 `NOTA_FISCAL_CTE_ID` apontando para nota inexistente; 1 evento sem documento; 56 chaves fora de 44 dígitos; 0 empresas órfãs | — |

Leitura dos números:

- O **CT-e destinado (frete de entrada) é o uso real e grande**.
- A NF-e é usada para consultar, manifestar e conferir, mas **quase ninguém lança a nota de entrada pelo manifesto**.
- **Qive** (provedor que já está na web, só para consulta): ativa em produção em **14 empresas de 2 bases**. As duas também têm manifesto nos 12 meses.
- Rotina automática: `DATA_ULTIMA_CONSULTA_NSU_NFE` nos últimos 7 dias em **1 empresa**, nos últimos 90 dias em 15. O `.ini` do serviço não está no banco.
- Ressalva: o 241 é servidor de testes, com cópias das bases. As datas vão até 19/11/2026, então os números indicam a ordem de grandeza da produção, mas não substituem uma medição no servidor de produção.

### 2.3 Certificado (A1 × A3)

Em `param_nfe` do 241 há 334 linhas:

- 300 com número de série;
- **254 com `CAMINHO_CERTIFICADO` .pfx/.p12** (A1 em arquivo) e nenhuma com outro tipo de arquivo;
- 24 com o .pfx do serviço (`CAMINHO_CERTIFICADO_SERVICO_NFE`).

Nas 26 bases que usaram o manifesto em 12 meses, **24 têm o caminho .pfx**.

O banco **não prova** que o certificado é A3: um número de série sem caminho (46 linhas) pode ser um A3 ou um A1 instalado à mão. Para ter certeza:

- conferir a validade e o emissor na máquina do cliente (`certmgr`: um A3 aparece com o provedor do token, como SafeNet ou Watchdata);
- ou, quando a tela da web pedir o envio do .pfx, quem não tiver o arquivo é A3.

Conclusão: **a grande maioria é A1**.

## 3. O que a web já tem (`origin/master`)

- **Nada de manifesto, NSU, assinatura de XML ou certificado digital** na API e no front. As dependências são `pdfkit`, `html-pdf` e `node-cron`; não há `xml-crypto` nem `node-forge`.
- Já existe a leitura de XML de NF-e e o **DANFE em PDF**: `services/vendas/impressao_faturamento/danfe/{xml,leitura,pdf}.js`.
- Já existe o provedor **Qive** em três telas só de consulta, que não gravam nada:
  - Notas Fiscais Qive (433.109);
  - NFS-e Qive;
  - CT-e Qive.
  
  Elas trazem cliente HTTP, chaves da `integracao_qive`, conferência do fornecedor e dos produtos "como o desktop confere antes de faturar", XML e DANFE. Arquivos: `services/vendas/qive/`, `notas_qive/`, `cte_qive/`, `nfse_qive/`, rotas `qive_invoices`, `qive_service_invoices` e `qive_transport_documents`. **Esse trabalho pode ser reaproveitado** (resumo, conferência e DANFE) na tela de documentos recebidos.
- MDF-e (`services/vendas/mdfe.js`): só consulta. Transmitir, cancelar etc. ficam no desktop, porque precisam do certificado e do ACBr. O `ServiceAPI` não tem DF-e.
- A web **não lança nota de entrada a partir de XML** (a gravação de `cad_nf` de entrada continua no desktop, `TForm_NF.btnImportarXmlClick`, cerca de 2.200 linhas).

## 4. Direto na SEFAZ × provedor

Pontos técnicos (NT 2014.002 v1.40 e documentação pública):

- **Distribuição** (`NFeDistribuicaoDFe` / `CTeDistribuicaoDFe`):
  - SOAP com **TLS mútuo** (certificado de cliente);
  - **não exige assinatura de XML**;
  - até 50 documentos por chamada;
  - 137 ou `ultNSU = maxNSU` → esperar **1 h**; fora disso, **656 bloqueia o CNPJ por 1 h**;
  - consultas por chave ou NSU: 20 por hora;
  - documentos disponíveis por cerca de 90 dias;
  - **NSU só é gerado para quem consultou nos últimos 60 dias**;
  - o `procNFe` completo só vem depois da **ciência ou da confirmação**.
- **Manifestação** (`NFeRecepcaoEvento4`, `cOrgao 91`):
  - XML **assinado** (XMLDSig);
  - lote de 1 a 20 eventos;
  - Ciência em **10 dias**; conclusivas em **90 dias desde 01/06/2026** (Ajuste SINIEF 14/26; antes eram 180). Sem manifestação, a nota é considerada confirmada;
  - prazos menores (10/15/20/35/70 dias) para quem é obrigado: combustíveis, cigarros, bebidas e água mineral.

| Critério | Direto na SEFAZ (API Node) | Provedor (Focus NFe, NFe.io, Tecnospeed PlugStorage, Qive) |
|---|---|---|
| Esforço inicial | Médio: 2 serviços SOAP + TLS mútuo + assinatura de evento (xml-crypto/node-forge, MIT) + agendador de NSU. Cerca de 3–4 semanas para NF-e e CT-e com as telas. `node-sped-nfe` (MIT, um só mantenedor) serve de referência | Médio-baixo: cliente REST e telas. Cerca de 2–3 semanas (o molde Qive já existe) |
| Custo recorrente | Nenhum (servidor que já existe) | Só a Focus publica preço: Start R$ 119,90 para 3 CNPJs + R$ 39,90 por CNPJ adicional; Growth R$ 572 para 4.000 documentos + R$ 0,125 por excedente, **contando cada documento recebido**. Com as 36 a 45 empresas e cerca de 62 mil documentos por ano medidos: **≈ R$ 1.000 a 1.800 por mês (R$ 12 a 22 mil por ano)**. NFe.io e Tecnospeed: preço não público |
| Certificado | A1 enviado pela tela e guardado **cifrado** na nossa base; não sai da Xkey | A1 enviado e guardado **no provedor** (terceiro com o e-CNPJ do cliente); A3 também não funciona |
| A3 | Não funciona em servidor (continua no desktop) | Idem |
| Riscos | 656 por erro de agendamento (controlado com **um único consumidor por CNPJ**); mudanças de NT; TLS da cadeia ICP-Brasil no Node (`ca` explícito); trava de produção como `QIVE_LIBERADO` | Lock-in no formato do provedor; custo por documento crescendo com o CT-e; **conflito de NSU** se o provedor e o desktop consomem o mesmo CNPJ; dados fiscais em terceiro |
| Manutenção | Interna: acompanhar NT (há poucas mudanças por ano) | Do provedor, mas acompanhar a API dele |
| CT-e | Mesma lógica (`CTeDistribuicaoDFe` + evento 610110) | Focus e NFe.io têm; varia nos demais |

### Recomendação

**Confirmo a recomendação preliminar (direto na SEFAZ), com cinco correções:**

1. **O CT-e deve entrar cedo, não por último.** É o maior volume (51 mil por ano) e o único lançamento usado de fato (63% viram nota de frete).
2. **O lançamento da nota de entrada a partir da NF-e** (0 em 12 meses) pode ficar para depois, ou ser só "abrir no desktop". A prioridade é consultar, manifestar dentro do prazo, baixar o XML e conferir.
3. **Não automatizar a ciência para tudo sem decidir**: quem dá ciência fica obrigado a uma manifestação conclusiva em 90 dias.
4. **Coexistência com a Qive** (14 empresas): a Qive também captura com o certificado do cliente. Empresa com Qive ativa não deve ter a distribuição pela web sem confirmar com a Qive como ela consome (risco de 656). Proposta: escolher por empresa.
5. **Provedor só quando a web emitir NF-e** continua válido. Com os números de hoje, o provedor custaria cerca de R$ 12 a 22 mil por ano e entregaria o e-CNPJ a terceiros, sem reduzir o esforço de forma relevante. A parte difícil (fila, NSU, telas, lançamento) é nossa nos dois casos.

## 5. Etapas propostas

| Etapa | O quê |
|---|---|
| 0 | Revisão e script do banco: `dfe_configuracao` (por empresa: `PROCESSADO_POR` DESKTOP/WEB, certificado .pfx cifrado AES-256-GCM, validade, CNPJ do certificado, automático, intervalo); `eve_manifesto` com auto_increment e índice comum; unicidade `nfe_destinadas` (EMPRESA, TIPO_NFE, CHAVE_NFE); índices (EMPRESA, TIPO_NFE, DATA_EMISSAO), NSU e `xml_manifesto_nfe.ID_NFE_DESTINADAS`; correção de `SITUACAO_MANIFESTO` trocada (de/para com base em `eve_manifesto`); órfãos → NULL. O NSU continua em `param_nfe`/`param_cte` (compatível com a volta para o desktop) |
| 1 | Certificado e conexão: tela "Certificado digital" (enviar .pfx + senha, mostrar titular, CNPJ e validade, aviso de vencimento no sino), cliente SOAP com TLS mútuo, trava `DFE_LIBERADO=S`, simulador local e teste em **homologação** (`hom1.nfe.fazenda.gov.br`, a confirmar no portal) |
| 2 | Consulta (NF-e): agendador por CNPJ com as regras da NT (1 h após 137, 656 respeitado sem "consultar mesmo assim", um consumidor por CNPJ, consulta ao menos a cada poucos dias para não perder a regra dos 60 dias), atualização do resumo, `procNFe` e cancelamento; tela "Documentos recebidos" no padrão de listagem |
| 3 | Manifestação: 4 eventos em lote (até 20), justificativa de 15 a 255 caracteres, histórico de eventos, prazos no sino; download do XML completo após a ciência ou confirmação; DANFE e conferência de fornecedor e produtos (reaproveitando a Qive) |
| 4 | CT-e: distribuição + desacordo (610110, a confirmar órgão e prazo) + XML/DACTE, conferência do tomador |
| 5 | Desktop pula as empresas WEB: o serviço (`TimerConsultaManifestoNFe`) e os botões Consultar das duas telas. Ajuste mínimo, como no Xkey Marketplace |
| 6 | Lançamento da entrada (CT-e frete e NF-e) na web: depende da nota de entrada existir na web; até lá, "abrir no desktop" |
| 7 | Wiki (`saxweb-documentos-recebidos`, `saxweb-certificado-digital`), artefato de refatoração, testes de tela |

## 6. Decisões para aprovar

1. **Caminho técnico**: direto na SEFAZ pela API Node, sem provedor (recomendado); provedor só quando a web emitir NF-e.
2. **Certificado A1**: enviado pela tela, guardado cifrado (chave em variável de ambiente, contexto por empresa) e com a senha que nunca volta à tela. **Recomendo** também ler o .pfx de `CAMINHO_CERTIFICADO_SERVICO_NFE` só se o arquivo for enviado; nunca ler a senha em texto puro do desktop.
3. **A3**: não é suportado na web. A empresa com A3 continua no desktop (`PROCESSADO_POR = DESKTOP`), e a tela mostra o motivo (recomendado). Alternativa: agente local no Windows (fora do escopo).
4. **Quem processa**: chave por empresa `PROCESSADO_POR` (DESKTOP padrão / WEB), nunca os dois; o NSU fica em `param_nfe`/`param_cte` para a volta funcionar (recomendado, como no Xkey Marketplace).
5. **Empresas com Qive ativa**: ficam fora da distribuição pela web até confirmar com a Qive se ela consome a DistDFe com o mesmo CNPJ (recomendado); ou a empresa escolhe uma das duas.
6. **Rotina automática**: na API (`node-cron`), liga e desliga por empresa (`DFE_AGENDADO=S` no servidor); intervalo padrão de **60 min** com espera de 1 h após o 137 e 656 respeitado; mínimo de 60 min e sem "consultar mesmo assim" (recomendado). O botão "Consultar agora" só aparece fora da janela de bloqueio.
7. **Ciência automática** para baixar o XML completo: a) nunca; b) só ao pedir o XML (recomendado: o usuário vê que fica obrigado a concluir em 90 dias); c) automática para todas.
8. **Prazos no sino**: avisar 5 dias antes de vencer a ciência (10 dias) e 15 e 5 dias antes da conclusiva (90 dias desde 01/06/2026). Prazos especiais (combustíveis e outros obrigados) por parâmetro da empresa "Obrigada à manifestação (prazos reduzidos)" (recomendado).
9. **Situação trocada no banco**: o script corrige o histórico com base em `eve_manifesto` quando há evento e, sem evento, marca como "a conferir" (recomendado); ou deixa como está e só a web grava certo. **Isso afeta o desktop**: a correção do `CASE` ou da gravação no desktop seria um ajuste mínimo a autorizar.
10. **Unicidade**: trocar UNIQUE(CHAVE_NFE) por (EMPRESA, TIPO_NFE, CHAVE_NFE) (recomendado); avisar o impacto no `ON DUPLICATE` do desktop, que passa a inserir em vez de sobrescrever (comportamento correto).
11. **Permissões**:
    - a) código novo na faixa 1000+ (reservar o próximo livre no `saxweb-ia/registro/permissoes.md`, hoje após 1042) "Documentos fiscais recebidos (MD-e)", com:
      - .01 Consultar;
      - .02 Buscar na SEFAZ;
      - .03 Manifestar;
      - .04 Lançar entrada;
      - .05 Relatórios/Exportar;
      - .06 Certificado e configuração;
      
      com o XML e o TRV do desktop atualizados (recomendado);
    - b) reaproveitar 033.20 (NF-e) e 485.01 (CT-e) como o desktop faz, sem controle por ação.
    
    Proposta: aceitar 033.20/485.01 também para consultar, para quem já tem acesso hoje.
12. **Telas**: uma tela "Documentos recebidos" (NF-e e CT-e com filtro de tipo) no padrão de listagem: seleção múltipla, filtro avançado, colunas, exportação, prévia com os itens e os eventos, "Mais ações" (manifestar, baixar XML, DANFE/DACTE, abrir a nota lançada). Recomendado no lugar das duas telas do desktop. Mais uma tela "Certificado digital" por empresa (em Empresas ou Parâmetros > Integrações).
13. **Lançamento da nota de entrada**: fica para a etapa 6, depois da nota de entrada da web. Até lá "abrir no desktop" e conferência (fornecedor, produtos pela mesma ordem do desktop) na prévia (recomendado). Fornecedor não cadastrado: oferecer o cadastro a partir do XML (melhoria) ou manter o bloqueio do desktop.
14. **XML**: guardar o resumo e o `procNFe` em tabela separada (comprimido) em vez de `nfe_destinadas.XML`, para a listagem não ler longtext (recomendado); ou manter a coluna do desktop.
15. **Log**: tabela de log da comunicação (30 dias, sem dados do certificado), como `xlog.log_plug4market`, mais auditoria dos eventos enviados (quem, quando, IP).
16. **Ambiente**: o da empresa (`param_nfe.AMBIENTE`) ou um próprio da web (recomendado, com homologação no piloto).
17. **Piloto**: uma empresa com A1, CT-e e NF-e e sem Qive, escolhida pelo usuário.
18. **Wiki**: posts "SAX Web: documentos fiscais recebidos" e "SAX Web: certificado digital", com prints do demo (o demo precisa de simulador da SEFAZ e de documentos fictícios).

## Perguntas em aberto

- Confirmar no portal oficial as URLs de homologação (`hom` × `hom1`) e de produção do `CTeDistribuicaoDFe`, o órgão e o prazo do evento 610110.
- Qual código de evento o ACBr gera em `TFRM_ConsultaManifestoCTE.EnviarManifesto` com `teManifDestOperNaoRealizada` (210240 seria rejeitado no CT-e).
- Os números são do 241 (testes). Vale medir em produção antes do piloto?
- Quantas empresas têm a rotina automática ligada no `.ini` do ServiceIntegracao (não está no banco)?
