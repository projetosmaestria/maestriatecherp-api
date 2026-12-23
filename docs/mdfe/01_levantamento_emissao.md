# Emissão de MDF-e no SAX Web pelo SysNF: levantamento e decisões

Decisões aprovadas em 22/12/2026. Base: SAX desktop, `Forms And Units/VENDAS/NFe.pas` (`ADDMDFe`, `DadosBancariosMDFe`, `MunicipioDestinoDocumentoMDFe`, `Recepcao`), `Forms And Units/_Shared/uConsMDFe.pas` (consulta) e `Forms And Units/VENDAS/form_cadastro/u_cadastroMDFE.pas` (cadastro).

Etapa 1: transmitir, consultar a situação na SEFAZ, DAMDFE e as validações novas do cadastro. Encerrar, encerrar por XML e cancelar são a etapa 2 (`02_eventos.md`). Recuperar o XML, avisar MDF-e em aberto e a prévia lateral são a etapa 3 (`04_xml_abertos_previa.md`).

## Decisões

1. **Emissor**: SysNF (`services/fiscal/sysnf/mdfe.js` e `mdfe_payload.js`), no molde do CT-e. A empresa habilita "mdfe" em Empresas > Parâmetros da empresa > SysNF (`empresas.SYSNF_TIPOS`).
2. **Modal**: só rodoviário. Os demais são recusados com aviso. O valor 7, de MDF-e antigos, vale como rodoviário: o SysNF recusa 7, então a API não envia `ide.modal` e ele preenche 1.
3. **Contingência**: não há (`tpEmis` sempre 1).
4. **Série da chave**: o código interno (`cad_mdfe.serie`), como no desktop, e não `series.SERIE`. Acima de 999 é pendência na prévia, porque o leiaute não aceita.
5. **Envio sem resposta conclusiva**: fica P (pendente) e nunca é reenviado. Só "Consultar na SEFAZ" resolve.
6. **Protocolo**: `protocolo_mdfe` é sempre o da autorização. Nos MDF-e antigos, em que o desktop gravou por cima o do evento, vale o `nProt` do `protMDFe` guardado em `xml_mdfe.XML_NFE`.
7. **CIOT, NCM e pagamento**: conferidos ao gravar o cadastro e antes de transmitir, pela mesma função (`services/vendas/mdfe_cadastro/exigencias.js`). O MDF-e já gravado continua abrindo.
8. **Conta do pagamento do frete**: a do tipo de recebimento das parcelas do CT-e; depois a "Conta padrão PIX" da empresa; sem nenhuma, pendência (chamado 52365).
9. **Permissões**: 033.20 para prévia, transmitir e consultar; 033.02 para o DAMDFE. Nenhum código novo.
10. **Banco**: nenhuma mudança de estrutura. MDF-e com `CANCELADA = 'S'` é cancelado mesmo com situação A.

## Regras oficiais

**Transporte para terceiros** = modal 1 e (tpEmit 1, ou tpEmit 3, ou tpEmit 2 com `tpTransp` no XML). O `tpTransp` só vai quando o veículo não é do emitente, então carga própria em veículo próprio não cai em nenhuma das exigências.

| Rejeição | Fonte | Quando | O que falta | Tratamento |
|---|---|---|---|---|
| 684 | NT 2026.001 v1.00 | Transporte para terceiros | CIOT | Bloqueia |
| 301 | NT 2025.001 v1.03 | Transporte para terceiros com um único documento | NCM do produto predominante | Bloqueia |
| 302 | NT 2025.001 v1.03 | A mesma da 301 | Pagamento do frete (`infPag`) | Bloqueia |
| 303 e 304 | NT 2025.001 v1.03 | RNTRC de TAC ou equiparado (cadastro da ANTT) | Pagamento com banco; CIOT | Só avisa |
| Contratante, seguro, CEP da carga lotação | Não estão nas duas notas técnicas | | | Só avisa |

- `tpCarga` 01 a 12; `tpComp` 01, 02, 03, 04 e 99 (vai sempre 04, frete); `tpValePed` só 01 e 04 (o cadastro não tem o campo: não é enviado).
- `cUnid` só 01 (KG) e 02 (TON). A tag CIOT é opcional no leiaute, mas o CPF ou CNPJ do responsável não é.
- `infPrazo/nParcela` tem sempre três dígitos. O `cStat` pode ter três ou quatro.

## Situação do MDF-e

| Retorno | Situação | Pode transmitir de novo |
|---|---|---|
| 200 autorizado | A, com chave, protocolo, digest, ambiente, datas e o `mdfeProc` | Não |
| 400 rejeitado | R, com o motivo | Sim |
| 202 pendente (sem resposta, 204, 999, 100 sem protocolo), falha de rede, 5xx | P, com a chave | Não: consultar |
| 409 `numero_ja_utilizado` | Consulta a chave que o SysNF devolveu: autorizada vira A; se não, P | Não: consultar |
| Recusa antes do envio: 400 `numero_obrigatorio` e `uf_divergente`, 403, 409 `ambiente_divergente`, 422, 500 `assinatura_invalida`, 503 `banco_indisponivel` e `leiaute_indisponivel` | Volta à anterior (N ou R), com a chave e a data anteriores | Sim |

A linha é travada (T) antes de chamar o SysNF, já com a chave: o código numérico é sorteado na API, então mesmo sem nenhuma resposta existe uma chave a consultar. A consulta não libera um T com menos de dois minutos.

Consulta na SEFAZ: 100 → A; 132 → E, com a data do evento 110112; 101 → C e `CANCELADA = 'S'`; 100 num E sem o evento de encerramento → A (`03_pagamento_frete.md`); 217 num P ou T → R. Qualquer outro retorno não muda nada.

## Diferenças em relação ao desktop

| Desktop | SAX Web |
|---|---|
| Marcava A antes de conferir o status | A só com a autorização |
| Falha de consulta gravava R | Não muda a situação |
| Gravava o protocolo do encerramento por cima do da autorização | Preserva o da autorização |
| Mandava só o primeiro condutor | Todos, até 10 |
| `idUnidCarga` "AB45" e RENAVAM "123456789" fixos, lacre vazio | Só o que está no cadastro |
| `capKG` do reboque 0 | A capacidade do cadastro |
| Totais gravados no cadastro | Contados pelos documentos enviados |
| Unidade M3, Un, LT, MMBTU e Outros seguiam para o XML | Recusada com mensagem |
| Banco com o dígito (756-0 virava 7560) | Sem o dígito (756) |
| `infLotacao` sem conferir | Só com um documento e os dois CEP |
| Gravava `AMBIENTE_MDFE` 0 | 1 ou 2, o da `param_nfe` (0 vale como homologação, como no CT-e) |
| IE "ISENTO" do emitente | A tag não vai (o leiaute só aceita números) |

Igual ao desktop: o pagador do `infPag` é o cliente do campo "emitente" do CT-e (`cad_cte.ID_EMITENTE`) e, sem ele, a própria empresa. Na carga fracionada, cada documento vai para a cidade do destinatário (NF-e) ou do fim da prestação (CT-e). Os seguros vêm de `mdfe_seguros` e, com ela vazia, das colunas antigas de `cad_mdfe`.

## DAMDFE

Sai do SysNF pela chave. O que o SysNF não tem (transmitido pelo desktop) e o cancelado saem do XML guardado em `xml_mdfe`, com a marca de encerrado ou cancelado, a data e, quando conhecido, o protocolo do evento. Sem o XML, a API responde 404 `sem_xml`.

## A confirmar

- **Pagador do `infPag`**: o leiaute pede o responsável pelo pagamento do frete, que seria o tomador do CT-e. Hoje vai o mesmo do desktop.
- **Carga lotação de terceiros com NF-e** (tpEmit 3, ou 2 com veículo de terceiro): resolvido na etapa 2, com o pagamento do frete informado no próprio MDF-e (`03_pagamento_frete.md`).
- **Unidades de peso e modais do cadastro**: a tela ainda oferece M3, Un, LT, MMBTU e Outros, e os modais aéreo, aquaviário e ferroviário. A prévia recusa.
- **RNTRC do proprietário do veículo**: obrigatório no leiaute, mas o cadastro não exige. A prévia recusa.
- **Homologação real**: só o modo simulado do SysNF foi usado.
