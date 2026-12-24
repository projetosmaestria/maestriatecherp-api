# Guia GNRE do faturamento: levantamento, decisões e etapas

- Data: 24/12/2026. Decisões aprovadas em 24/12/2026 (as 14, com a recomendação de cada uma). Sem chamado: Melhoria interna.
- Fontes: SAX desktop (`../newsax`, ramo `develop`), só consulta; manual do Portal GNRE versão 2.18; bases de teste, só leitura.
- Itens do artefato (Gerenciador de faturamentos): Gerar, Transmitir, Imprimir, Consultar situação, Alterar dados e GNRe em lote.

## O que o desktop faz

| Ação | Onde (`Forms And Units`) | Permissão conferida |
|---|---|---|
| Gerar guia GNRE | `VENDAS/ConsNF.pas` `menuGerarGNREClick` (l. 3659) abre `VENDAS/PgtoSubstTribut.pas`; grava por `uGNRe.pas` `salvar` (l. 233) | 033.34 |
| Transmitir | `ConsNF.pas` `ransmitirGNRe1Click` (l. 9223) | 033.37 |
| Imprimir | `ConsNF.pas` `ImprimirGNRe1Click` (l. 2389) | 033.38 |
| Consultar situação | `ConsNF.pas` `ConsultarSituao2Click` (l. 7428) | 033.39 |
| Alterar dados | `ConsNF.pas` (l. 1693) e `uFrmAlterarDadosGNRe.pas` | 033.40 |
| Transmissão em lote | `uFrmTransmissaoGNReLote.pas` | 710.01 e 710.02 |

- **Imposto e valor**: `transacoes.CALCULO_GUIA_GNRE`: `ICMS` usa `cad_nf.VALOR_ICMS_SUB`, `DIFAL` usa `VALOR_DIFAL` e `ICMS_FCP` soma `VALOR_ICMS_SUB` e `VALOR_FCP`.
- **Gravação**: uma conta a pagar (`financeiro.ct_pagar`, ligada à nota por `CHAVE_MVTO`) e a guia (`principal.gnre`).
- **Padrões**: `parametro_gnre` (empresa) e `parametro_gnre_padrao_estado` (UF de destino).
- **Nomes no catálogo de permissões**: a 033.39 e a 033.40 se chamam "Transmitir NFCom" e "Cancelar NFCom" em `PERMISSOES.xml`, mas são os códigos que o desktop confere nas ações da GNRE. O SAX Web confere os mesmos códigos, e o aviso cita o nome do catálogo, que é o que o supervisor encontra.

### Defeitos do desktop corrigidos aqui

1. A conta a pagar e a guia eram gravadas sem transação: uma falha deixava a conta sem guia.
2. Nota sem valor de imposto não abria a tela e não dizia o motivo.
3. A referência era sugerida pelo vencimento, e não pela emissão, e não ficava gravada.
4. A guia rejeitada não guardava o motivo na consulta (etapa 2).
5. `parametro_gnre_padrao_estado.TIPO_IMPOSTO` tinha `ICMS +FCP`, e a tela grava `ICMS_FCP`.

## Decisões aprovadas

1. Transmissão pela API, com o certificado A1 já guardado para os documentos recebidos, sem o SysNF.
2. A guia é oferecida ao faturar, quando houver valor, e fica também em "Mais ações".
3. Nota sem valor de imposto mostra o motivo.
4. A conta a pagar e a guia são gravadas juntas ou nenhuma é.
5. Só bloqueia guia repetida do mesmo imposto na nota.
6. Vencimento sugerido pela data de emissão; referência sugerida pela emissão e editável já ao gerar.
7. A data do despacho aduaneiro é pedida quando o campo extra do documento de origem exige.
8. A consulta grava também a rejeição, com o motivo.
9. O PDF é o devolvido pelo portal.
10. Lote: selecionadas ou filtradas, conferência antes, envia só as válidas e mostra o resultado de cada uma.
11. Excluir a nota: a guia não transmitida sai junto com a conta em aberto; a transmitida bloqueia.
12. Parâmetros em Parâmetros da empresa (ambiente, último lote e padrões por UF). Pastas, schemas e certificado do Windows ficam só no desktop.
13. Permissões existentes (033.34, 033.37 a 033.40, 710.01 e 710.02), sem código novo.
14. Auditoria de geração, alteração, transmissão e consulta.

### Definido na implementação

- **Cancelar a nota** segue a regra da exclusão (decisão 11). Sem isso, a chave estrangeira da guia recusava apagar a conta a pagar depois de a SEFAZ já ter cancelado a nota.
- **Colunas novas** em `gnre`, necessárias às decisões 6 e 7: `MES_REFERENCIA`, `ANO_REFERENCIA` e `DATA_DESPACHO_ADUANEIRO`. O desktop lista as colunas ao gravar e não é afetado.
- Uma UF só tem um padrão por empresa, porque a busca é pela UF da nota.

## Banco (`scripts_banco/script_gnre.sql`)

- `gnre.NOTA_FISCAL_ID` e `CONTA_PAGAR_ID` aceitam nulo; vínculos órfãos ou zerados viram NULL. Nenhuma guia é excluída.
- `ICMS +FCP` vira `ICMS_FCP` nos padrões por UF.
- Guia repetida é impedida pela API, com a nota travada, sem chave única.

## Transmissão, consulta e PDF (etapa 2)

- **Leiaute** 2.00, SOAP 1.2 (`GnreLoteRecepcao` e `GnreResultadoLote`), uma guia por lote. A guia não é assinada: o portal identifica o contribuinte pelo certificado do TLS.
- **Envio em três passos**: o XML e o lote são gravados antes, com a nota travada; o portal é chamado; o recibo ou a recusa é gravado. O envio nunca é repetido sozinho.
  - O portal com certeza não recebeu (sem conexão, certificado, servidor não liberado): a guia volta a ser como era.
  - Não dá para saber (tempo esgotado, conexão caída, resposta estranha): situação **Enviada, sem resposta do portal**, e um novo envio exige a confirmação do usuário (`confirmar_reenvio`), porque pode criar uma segunda guia.
  - Recusada na chegada (sem recibo): rejeitada, com o motivo.
- **Consulta** a partir de 30 segundos do envio (a tela faz uma sozinha). Erro da própria consulta (recibo que não existe, por exemplo) não muda a guia.
- **PDF** pedido só ao imprimir, porque deixa a resposta do portal mais lenta.
- **Ambiente**: a guia não tem coluna de ambiente. A enviada em homologação leva "(ambiente de testes)" no fim da descrição do retorno; ela pode ser alterada e transmitida de novo quando a empresa passar à produção.
- **SP e ES** não recebem a GNRE por este serviço (rejeição 201): a transmissão é bloqueada com a orientação, como no desktop.
- **Conferido antes de enviar**: nota não cancelada, conta a pagar com valor e vencimento de hoje em diante, receita, documento, chave da NF-e quando o documento pede, campo extra e os dados da empresa e do cliente.

Diferenças do desktop: só vai a inscrição estadual do destinatário (com a do emitente, que é de outra UF, o portal recusa); o campo extra de despacho leva a data do despacho, e não a emissão; a rejeição fica gravada com o motivo.

Servidor: `GNRE_LIBERADO=S` libera as chamadas (separada da `DFE_LIBERADO`), com `DFE_CHAVE_CRIPTOGRAFIA` e `DFE_CA_ARQUIVO`. A empresa precisa do certificado A1 enviado na configuração dos documentos recebidos e do CNPJ habilitado no Portal GNRE. As chamadas ficam em `xlog.log_dfe`, sem o XML. **Ainda não testado com o portal real, nem em homologação.**

## Etapas

| Etapa | Conteúdo | Situação |
|---|---|---|
| 1 | Banco, parâmetros da empresa, gerar, alterar dados, exclusão e cancelamento da nota | Feita em 24/12/2026 |
| 2 | Transmitir, consultar a situação e imprimir | Feita em 24/12/2026 |
| 3 | Lote e oferta da guia ao faturar | Pendente |

## Onde está no código

- Regras e gravação: `services/fiscal/gnre/{regras,guia,parametros}.js`; portal: `services/fiscal/gnre/{mensagens,portal,transmissao}.js`; permissões e auditoria: `controllers/fiscal/gnre.js`.
- Rotas (`routes/fiscal/gnre_faturamento.js` e `gnre.js`): `GET/POST /faturamentos/:id/gnre`, `PUT /faturamentos/:id/gnre/:guia`, `POST .../transmitir`, `POST .../consultar`, `GET .../pdf` e `GET/PUT /gnre/parametros/:filial`.
- Exclusão e cancelamento: `services/financeiro/faturamento_exclusao.js` e `faturamento_cancelamento.js`.
- SAX Web: `public/dist/js/financial/billings/utils/gnre.js` e `public/dist/js/param/companies/gnre.js`.
- Testes: `test/fiscal/gnre_{regras,controller,rotas,transmissao}.test.js`; demo: `demo/dados/gnre.js` (notas 88101 a 88106) e o portal simulado `demo/gnre_simulado.js`.
