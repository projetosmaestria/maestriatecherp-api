# Documentos fiscais recebidos (MD-e e Distribuição DF-e) no SAX Web

No código: `dfe` (API `/dfe`, `services/fiscal/dfe/`). Para o usuário: **Documentos fiscais recebidos** (Vendas) e
**Certificado digital e configuração**. Levantamento em `levantamento.md`; decisões aprovadas e as da implementação em
`decisoes.md`. Piloto: **engepad (Amplisign)** — nada aplicado nela ainda.

## Situação (29/11/2026)

| Etapa | O que é | Situação |
|---|---|---|
| 0 | Banco: `dfe_configuracao`, `dfe_documento_xml`, `xlog.log_dfe`, unicidade e índices de `nfe_destinadas`, `eve_manifesto` com AUTO_INCREMENT, correções de situação, órfãos → NULL, permissão 1043 | Pronto (`scripts_banco/script_manifesto_destinatario.sql` + `versao_sax/`); testado 2x em `itmdea_*`/`itmdeb_*` e aplicado no demo; **não** gravado na `versao_script_sax` |
| 1 | Certificado A1 (tela, cifra, aviso de vencimento), cliente HTTPS com TLS mútuo, trava `DFE_LIBERADO`, simulador, "Testar conexão" | Pronto |
| 2 | Consulta (distribuição NF-e/CT-e por NSU, NT 2014.002), rotina `DFE_AGENDADO`, "Buscar agora", Qive fora | Pronto |
| 3 | Manifestação (210200/210210/210220/210240), XML completo com ciência pedida, DANFE, prazos no sino, auditoria | Pronto |
| 4 | CT-e: distribuição, desacordo 610110 na autorizadora, dados do CT-e na prévia | Pronto (DACTE não existe no master) |
| 5 | Desktop pula as empresas WEB | Ajuste do desktop com outro agente (`../newsax`) |
| 6 | Lançamento da entrada na web | Depois (até lá "Lançar pelo SAX desktop") |
| 7 | Wiki, artefato, testes de tela | Testes de tela prontos (`tests/telas/rotas.js`); wiki e artefato pendentes |

## Endereços da SEFAZ (conferidos em 29/11/2026)

| Serviço | Produção | Homologação | Fonte |
|---|---|---|---|
| NFeDistribuicaoDFe (AN) | `https://www1.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx` | `https://hom1.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx` | Portal NF-e, aviso de 22/02/2022 (o `hom.nfe` foi desligado em 23/05/2022 e trocado pelo `hom1.nfe`), reproduzido em netcpa.com.br; produção na página de webservices da SEFAZ-SP |
| NFeRecepcaoEvento4 (AN, cOrgao 91) | `https://www.nfe.fazenda.gov.br/NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx` | `https://hom1.nfe.fazenda.gov.br/NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx` | idem |
| CTeDistribuicaoDFe | `https://www1.cte.fazenda.gov.br/CTeDistribuicaoDFe/CTeDistribuicaoDFe.asmx` | `https://hom1.cte.fazenda.gov.br/...` **não confirmado** | Produção: lista de serviços nacionais (ajuda Alterdata). Homologação: sem fonte oficial — configurável |
| CTeRecepcaoEventoV4 (610110) | SEFAZ **autorizadora** do CT-e (UF do emitente). SP: `https://nfe.fazenda.sp.gov.br/CTeWS/WS/CTeRecepcaoEventoV4.asmx` | SP: `https://homologacao.nfe.fazenda.sp.gov.br/CTeWS/WS/CTeRecepcaoEventoV4.asmx` | portal.fazenda.sp.gov.br (CT-e, Webservices); leiaute do 610110 (versão 4.00, `indDesacordoOper`, `xObs` 15–255, 45 dias, autor = tomador) no guia flexdocs |

O portal nacional (nfe.fazenda.gov.br) não abriu para leitura automática (redirecionamentos); confirmar na homologação
real. Toda URL pode ser trocada sem mudar o código: `DFE_URL_<NFE_DIST|NFE_EVENTO|CTE_DIST>_<PRODUCAO|HOMOLOGACAO>` e
`DFE_URL_CTE_EVENTO_<UF>_<AMBIENTE>` (ou `DFE_URL_CTE_EVENTO_<AMBIENTE>` para todas as UFs).

## Variáveis de ambiente da API

| Variável | Efeito |
|---|---|
| `DFE_LIBERADO=S` | Libera chamadas para fora da máquina. Sem ela só o simulador local responde. **Só no servidor de produção**, nunca no 241 |
| `DFE_AGENDADO=S` | Liga as rotinas (consulta de hora em hora, avisos às 07:30). Nunca com `SAX_SEM_CRON`. Só **um** servidor |
| `DFE_CHAVE_CRIPTOGRAFIA` | Chave AES-256 (32 bytes base64 ou 64 hex) do certificado e da senha; `DFE_CHAVE_ANTERIOR` para a troca |
| `DFE_CA_ARQUIVO` | PEM com a cadeia ICP-Brasil dos servidores da SEFAZ (obrigatório para falar com a SEFAZ real) |
| `DFE_TEMPO_LIMITE_MS` | Tempo limite por chamada (padrão 30000) |
| `DFE_LOG_DIAS` | Retenção do `xlog.log_dfe` (padrão 30) |
| `DFE_URL_*` | Endereços (ver acima) |

## API (`/dfe`, `routes/fiscal/dfe.js`)

| Rota | Permissão |
|---|---|
| `GET /documentos`, `/documentos/filtros`, `/documentos/empresas`, `/documentos/:id`, `/documentos/:id/xml`, `/documentos/:id/danfe` | 1043.01 (033.20 = só NF-e; 485.01 = só CT-e) |
| `POST /documentos/manifestar { ids, evento, justificativa }` | 1043.03 |
| `POST /documentos/:id/xml_completo { ciencia }` | consulta; com `ciencia: true`, 1043.03 |
| `POST /empresas/:filial/buscar { tipo }` | 1043.02 |
| `GET /empresas`, `GET/PUT /empresas/:filial`, `POST/DELETE /empresas/:filial/certificado`, `POST /empresas/:filial/testar`, `GET /empresas/:filial/log` | 1043.06 |

Listagem: `filiais.condicao(req, 'n.EMPRESA')`; filtro avançado e colunas registrados como `documentos_recebidos` em
`filtro_salvo.js` e `grid_preferencia.js`. Auditoria em `log_alteracao` (`nfe_destinadas`, `dfe_configuracao`).

## Simulador e demo

- `demo/sefaz_dfe_simulado.js` (porta **3092**, subido pelo `demo/subir.sh`): HTTPS com certificado de servidor
  autoassinado e TLS mútuo (sem certificado de cliente → 403); distribuição NF-e/CT-e com `docZip` (gzip + base64),
  `resNFe`/`procNFe`/`resEvento`/`procCTe`/`procEventoCTe`, cStat 137/138/656/640; eventos com conferência da assinatura
  (135, 573, 595, 297); controles `/_simulador/config { bloquear656, falhar500, demorarMs, semDocumentos }`.
- `demo/dados/documentos_recebidos.js` (no `gerar_dados.js`): empresa 1 web com A1 fictício (busca, ciência com a
  conclusiva perto de vencer, confirmação com XML, desconhecimento, não realizada, CT-e em desacordo), empresa 2 no
  desktop com certificado vencendo em 20 dias, empresa 3 com a Qive ativa.

## Testes

`npx jest test/fiscal/dfe_` (sem banco; simulador em porta aleatória): regras de NSU/656/prazos/avisos, certificado
autoassinado, cifra por empresa, assinatura dos eventos (e a que não confere), leitura dos documentos, trava
`DFE_LIBERADO`, TLS mútuo, repetição do 500, distribuição com banco em memória (lotes, 137, 656, unicidade por empresa,
CT-e), manifestação (135, 573, justificativa, cancelada, CT-e, UF sem endereço), XML completo e o limite por chave,
controller (403 por função, 033.20/485.01, 404 de filial, 422, auditoria sem a senha, 429 do "Buscar agora").

## Pendências

- **Homologação real**: precisa de um certificado A1 de teste da Amplisign (engepad), fornecido pelo usuário, da cadeia
  ICP-Brasil em `DFE_CA_ARQUIVO` e de `DFE_LIBERADO=S` num servidor autorizado; confirmar as URLs de homologação (AN e
  CT-e) e o endereço do `CTeRecepcaoEventoV4` da UF autorizadora dos CT-e da Amplisign.
- Aplicar o script na engepad e gravar a versão na `versao_script_sax` na entrega (autorização do usuário).
- Permissão 1043 no `PERMISSOES.xml` e no `VENDAS-TREEVIEW.TRV` do desktop (com o agente do desktop) e no registro
  `saxweb-ia/registro/permissoes.md`.
- Etapa 5 (desktop), DACTE, wiki e artefato.
- Etapa 6 (lançamento): feita na entrega 4 da nota de entrada ([docs/nota_entrada/04_documentos_recebidos.md](../nota_entrada/04_documentos_recebidos.md)).
