# Documentos fiscais recebidos (MD-e e Distribuição DF-e) — decisões

Levantamento: `levantamento.md` (29/11/2026). As 18 decisões da seção 6 foram **aprovadas pelo usuário em 29/11/2026,
todas na recomendação**, com o **piloto na engepad (Amplisign)**. Abaixo, cada uma como ficou, mais os alinhamentos com
o ajuste do desktop e as decisões tomadas na implementação (para revisão).

## Aprovadas (29/11/2026)

| # | Decisão | Como ficou |
|---|---|---|
| 1 | Direto na SEFAZ pela API Node, sem provedor | `services/fiscal/dfe/` (SOAP 1.2 + TLS mútuo + XMLDSig). Provedor só quando a web emitir NF-e |
| 2 | A1 enviado pela tela, cifrado (chave em variável de ambiente, contexto por empresa), senha nunca volta | AES-256-GCM (`DFE_CHAVE_CRIPTOGRAFIA`, contexto `DFE_CERTIFICADO:<filial>` / `DFE_SENHA:<filial>`). Nunca lê `CAMINHO_CERTIFICADO*` nem `SENHA_CERTIFICADO_SERVICO_NFE` do desktop |
| 3 | A3 não é suportado na web | A empresa sem .pfx fica no desktop; a tela explica o motivo |
| 4 | Quem processa por empresa, nunca os dois; NSU continua em `param_nfe`/`param_cte` | `dfe_configuracao.PROCESSADO_POR` (DESKTOP padrão / WEB); a web grava `ULTIMO_NSU_NFE`, `MAX_NSU_NFE`, `DATA_ULTIMA_CONSULTA_NSU_NFE`, `DATA_BLOQUEIO_NSU_NFE` e `ULTIMO_NSU_CTE` |
| 5 | Empresa com Qive ativa fica fora da web | Detectada por `integracao_qive.ATIVO = 'S'` (a mesma tabela das telas Qive do master): não passa para WEB, a rotina e o "Buscar agora" recusam, e a tela mostra o motivo |
| 6 | Rotina na API, liga/desliga por empresa, 60 min, regras da NT, sem "consultar mesmo assim" | `cron.js` (minuto 7 de cada hora) só com `DFE_AGENDADO=S` e nunca com `SAX_SEM_CRON`; por empresa `AGENDADO = 'S'` e `PROCESSADO_POR = 'WEB'`; "Buscar agora" (1043.02) só fora da espera/bloqueio |
| 7 | Ciência só quando o usuário pede o XML completo | "Baixar XML completo" → 409 `precisa_ciencia` → a tela explica a obrigação da conclusiva e, confirmando, registra a ciência e baixa (`POST /dfe/documentos/:id/xml_completo { ciencia: true }`) |
| 8 | Prazos no sino: 5 dias antes da ciência e 15/5 antes da conclusiva; prazos reduzidos por parâmetro da empresa | `avisos.js` uma vez por dia; `dfe_configuracao.PRAZOS_REDUZIDOS` + `PRAZO_CONCLUSIVA_DIAS` (10 a 70) |
| 9 | Corrigir a "situação trocada" no histórico | **Revista com o agente do desktop**: o defeito era só na exibição do desktop; a gravação já estava certa. O script **não** inverte 2 e 4; só corrige NF-e com 1 sem evento 210200 mas com 210210 (→ 2, efeito do Importar XML antigo) e CT-e com 0 que tem evento (→ 3), e atualiza o comentário da coluna. Sem a coluna "a conferir" |
| 10 | Unicidade (EMPRESA, TIPO_NFE, CHAVE_NFE) | `UNQ_NFE_DESTINADAS_EMPRESA_CHAVE`; `CHAVE_NFE` vira índice comum |
| 11 | Permissão nova 1043 com 6 funções; 033.20/485.01 também consultam | 1043.01 a .06 no script; 033.20 dá acesso às NF-e e 485.01 aos CT-e (só consulta) |
| 12 | Uma tela "Documentos recebidos" (NF-e e CT-e) no padrão completo + tela "Certificado digital" | `sales/received_documents` e `sales/received_documents/configuracao` |
| 13 | Lançamento da entrada na etapa 6; até lá "abrir no desktop" e conferência na prévia | Prévia com a conferência do fornecedor e dos produtos (mesma ordem do desktop, reaproveitada das Notas Fiscais Qive); "Lançar pelo SAX desktop" explicava o caminho até 22/12/2026, quando o lançamento passou para a web ([nota_entrada/04](../nota_entrada/04_documentos_recebidos.md)) |
| 14 | XML em tabela separada comprimida | `dfe_documento_xml` (gzip). **Alinhado com o desktop**: o procNFe/procCTe também é gravado em `nfe_destinadas.XML`, porque o "Faturar" do desktop exige essa coluna; a listagem da web nunca a lê |
| 15 | Log da comunicação (30 dias, sem certificado) + auditoria | `xlog.log_dfe` + `utils/auditoria.js` (manifestação, XML completo, configuração e certificado, sem a senha) |
| 16 | Ambiente próprio da web | `dfe_configuracao.AMBIENTE_WEB` (homologação padrão) |
| 17 | Piloto | engepad (Amplisign). **Nada foi aplicado nela**: script e configuração só quando o piloto for marcado, com um A1 de teste fornecido pelo usuário |
| 18 | Wiki | Posts `saxweb-documentos-fiscais-recebidos` (o botão Ajuda já aponta) e `saxweb-certificado-digital` — pendentes (etapa 7) |

## Alinhamentos com o ajuste do desktop (29/11/2026)

1. Coluna da empresa em `dfe_configuracao`: **`FILIAL`** (o desktop procura `FILIAL`, `EMPRESA_ID`, `EMPRESA`, nessa ordem) + `PROCESSADO_POR`.
2. `SITUACAO_MANIFESTO`: 0 sem; 1 confirmação (210200); 2 ciência (210210); 3 desconhecimento (210220) na NF-e ou desacordo (610110) no CT-e; 4 operação não realizada (210240, só NF-e — a web nunca grava 4 em CT-e).
3. Decisão 14 × desktop: ver acima (XML também em `nfe_destinadas.XML`; `IMPORTOU_XML = 'S'`).
4. Os INSERTs do desktop não informam ID (ok com o AUTO_INCREMENT); a unicidade usa a coluna `EMPRESA` com esse nome.
5. O desktop espera 60 min com ultNSU = maxNSU e não tem mais "consultar mesmo assim" no 656 da NF-e (o CT-e do desktop segue sem controle de 656).

## Tomadas na implementação (para revisão)

1. **Porta do simulador: 3092** (a 3095 pedida é a do iFood simulado do módulo Food, que o `subir.sh` também sobe).
2. **Cadeia ICP-Brasil**: o Node não traz as raízes ICP-Brasil; a conexão real exige `DFE_CA_ARQUIVO` (PEM da cadeia). A conferência do certificado do servidor nunca é desligada fora do simulador local.
3. **Testar conexão** pede só o WSDL (`GET ?wsdl`) com TLS mútuo: não consulta documento nem conta para os limites da SEFAZ.
4. **Trava da consulta**: `CONSULTANDO_ATE` (UPDATE atômico, vence em 10 min) por empresa + trava em memória por CNPJ.
5. **Distribuição**: até 20 lotes de 50 por rodada; documento com erro é pulado e listado; outra rejeição que não 137/138/656 espera 1 h (não insiste).
6. **Cancelamento** (110111) recebido pela distribuição muda `SITUACAO_NFE` para C (o desktop não fazia); evento de manifestação do próprio CNPJ que chega pela distribuição entra em `eve_manifesto` com `ORIGEM = 'SEFAZ'`; a conclusiva prevalece sobre a ciência.
7. **Lote de manifestação**: até 20 NF-e por envio; 573 (duplicidade) conta como registrado; rejeição não é repetida (o desktop repetia a ciência sem limite).
8. **Empresas num lote**: só uma empresa por envio (cada uma tem o próprio certificado).
9. **Prazos**: base = data/hora da autorização (`DATA_AUTORIZACAO`, nova), senão a data da consulta, senão a emissão; conclusiva de 180 dias para autorização antes de 01/06/2026; CT-e: desacordo em até 45 dias. Avisos de conclusiva para quem tem ciência (ou para todas, na empresa obrigada).
10. **Evento do CT-e (610110)**: vai para a SEFAZ **autorizadora** (UF da chave), versão 4.00, `indDesacordoOper = 1`, `xObs` 15–255. Só o endereço de SP está no código (confirmado); as demais UFs por `DFE_URL_CTE_EVENTO_<UF>_<AMBIENTE>` — sem ele, a manifestação do CT-e explica que a UF não foi configurada.
11. **Datas na hora de Brasília**: todo acesso ao banco dos documentos recebidos usa a conexão do `_principal` (fuso -03:00), como o desktop grava.
12. **Certificado fictício** do demo e dos testes: autoassinado, "AC FICTICIA SAX WEB (SOMENTE TESTES)", gerado na hora (`certificado.gerarFicticio`).
13. **DACTE**: não existe no master; o CT-e mostra os dados na prévia e baixa o XML.
14. **Prazo que a SEFAZ confere (30/11/2026)**: a NT 2020.001 (v1.50, item 4 e regra de validação H03 — rejeição 596
    "Evento apresentado fora do prazo") e o Ajuste SINIEF 44/20 dão **10 dias da autorização para a ciência**; as
    conclusivas, 90 dias desde 01/06/2026 (Ajuste SINIEF 14/26; 180 antes) e o desacordo do CT-e, 45 dias. Fora do prazo
    a SEFAZ recusa: `regras.motivoPrazo` bloqueia o evento antes de enviar (menu acinzentado com o motivo, lote e API) e
    o "Baixar XML completo" de nota sem manifestação com a ciência vencida explica que é preciso registrar a confirmação
    (`ciencia_vencida` em `prazos`; a coluna Prazo mostra "Ciência vencida"). O prazo reduzido da empresa obrigada é
    obrigação dela, não regra de recusa: não bloqueia. O simulador responde 596 nos mesmos casos e 655 para a ciência
    depois da conclusiva.
