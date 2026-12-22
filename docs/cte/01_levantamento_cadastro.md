# Cadastro de CT-e no SAX Web: levantamento e decisões

Decisões aprovadas em 22/12/2026. Base: SAX desktop, `Forms And Units/VENDAS/form_cadastro/u_cadastroCTE.pas` (cadastro), `Forms And Units/VENDAS/CTe.pas` (transmissão) e `u_consultaCTE.pas` (consulta).

A emissão, o cancelamento, a carta de correção, o e-mail, o XML e a transmissão em lote já são feitos no SAX Web pelo SysNF (`services/fiscal/sysnf/cte*.js`). Incluir e alterar o CT-e passaram para o SAX Web nas etapas 6.1 a 6.3.

## Decisões

1. **Tela**: página única com seções recolhíveis, no molde do MDF-e, aberta pela Consulta CT-e (Novo, Editar, Visualizar).
2. **Origem**: a partir de nota do SAX, do XML da NF-e ou em branco, com várias notas no mesmo CT-e.
3. **Tipos**: primeiro o CT-e normal; depois complemento, substituto, subcontratação e redespacho. Anulação fica fora (não existe no leiaute 4.00).
4. **Modal**: só rodoviário.
5. **Alteração**: só CT-e não transmitido ou rejeitado, e bloqueada se qualquer parcela foi recebida ou tem boleto registrado.
6. **Tomador**: o código vem sempre da parte escolhida (remetente, expedidor, recebedor ou destinatário); só "outros" é livre.
7. **Unidade da carga**: as siglas conhecidas são convertidas (PC, BR, RL → UNIDADE; TO → TON) e as demais pedem a escolha do usuário, também na transmissão.
8. **Impostos**: calculados na API pelas regras do CT-e, com valor digitado quando não houver regra. Falta criar a escolha das regras de ICMS, PIS/COFINS e IBS/CBS.
9. **UF de origem da regra**: a do início da prestação (o desktop usa a de envio). **A confirmar com o fiscal.**
10. **CST**: só os aceitos (00, 20, 40, 41, 51, 90 e Simples Nacional), gravando a redução de base em `PERC_REDUCAO_BC` (na regra, `REDUCAO_BASE_ICMS`).
11. **Número**: pela série travada, como na nota de saída (`numeroDaSerie` de `services/financeiro/nota_nucleo.js`).
12. **Financeiro**: parcelas pela forma de pagamento e títulos na mesma transação, quando a transação gera financeiro.
13. **Permissão**: nova, na faixa 1000+ (reservar no `saxweb-ia`), para incluir e alterar; o script libera para quem tem a 033.20.
14. **Banco**: chave estrangeira de `cte_ibscbs` para `cad_cte`, com os órfãos recebendo `CTE_ID` nulo antes; índices em `cad_cte` (série + número, chave, data de saída), `cte_parcelas` e `cte_complementar` (`LIG_ID_CTE`).

## Etapas

- **6.1**: banco, regras de imposto e CT-e normal com financeiro.
- **6.2**: complemento, substituto, subcontratação, redespacho e XML de CT-e.
- **6.3**: CT-e em lote a partir das notas.

## Etapa 6.1 entregue (22/12/2026)

- API: `services/vendas/cte_cadastro/` (`tabelas`, `regras`, `impostos`, `origem`, `consulta`, `gravacao`, `auditoria`), `controllers/vendas/cte_cadastro.js` e as rotas `/consulta_cte/cadastro/*`, `POST /consulta_cte`, `GET /consulta_cte/:id/edicao` e `PUT /consulta_cte/:id`.
- Tela: `general/cte_consultation/create`, `edit/:id` e `view/:id` no SAX Web (página única, `form/*.js`).
- Banco: `scripts_banco/script_cte_cadastro.sql` (versão 4.4.5.9). Permissão 1065 - Cadastro de CT-e (.01 Incluir, .02 Alterar); visualizar segue a 033.01.
- Escolhas da implementação:
  - Regra de ICMS com CST 20 e incidência abaixo de 100 (jeito antigo de cadastrar a redução) grava a redução em `PERC_REDUCAO_BC`. Nos demais CST com incidência parcial, o XML sai com `vBC` já multiplicado pela incidência, para `vBC × pICMS = vICMS`.
  - Sem regra, vale o digitado; sem regra de IBS/CBS, o CT-e vai sem o grupo.
  - Expedidor e recebedor são fornecedores: para serem o tomador, precisam existir também como cliente, com o mesmo CNPJ/CPF.
  - CT-e rejeitado mantém o número. Na alteração, os títulos em aberto são excluídos e refeitos.
- A confirmar com o fiscal: a UF de origem das regras é a do início da prestação (decisão 9).

## Etapa 6.2 entregue (22/12/2026)

- Tipos: complemento (`TIPO_CTE` 1) e substituição (3). Serviços: subcontratação (`TIPO_SERV` 1), redespacho (2) e redespacho intermediário (3). Anulação e multimodal ficam só para visualizar.
- API: `services/vendas/cte_cadastro/referencia.js` (regras do CT-e de origem), `GET /consulta_cte/cadastro/origem/:codigo?tipo=1|3` e leitura do XML de CT-e em `POST /consulta_cte/cadastro/xml`. Sem mudança no banco.
- Tela: tipo do CT-e e tipo de serviço no mesmo formulário (`form/origem.js`), e "Complementar"/"Substituir" na prévia do CT-e autorizado.
- Gravação como no desktop: o complementado em `cte_complementar`; o substituído como documento `SUB` em `cte_documentos_anexos` (`LIG_ID_NOTA` é o código do CT-e original); o CT-e anterior como documento `CTE`.

### Regras da SEFAZ conferidas antes de gravar (MOC CT-e 4.00)

| Caso | Regra (rejeição) |
|---|---|
| Complemento | original autorizado (655), não substituído (657), da mesma empresa (269), mesmo tipo de serviço (835) e com até 12 meses (933) |
| Substituição | original autorizado (569), não substituído (570) nem complementado (659); mesmas partes (511, 512, 550, 551), UF (559, 560), tipo de serviço (834) e NF-e (734); tomador alterado só entre as partes do original (740) e da mesma UF (741) |
| Subcontratação e redespacho | CT-e anterior obrigatório (521), emissor igual ao da chave (733), tomador com o CNPJ base do emissor (745) e NF-e na carga (693), menos no redespacho intermediário, que não aceita (694) |
| Contingência (SVC) | só CT-e normal (517) |

Só avisam, porque o SAX não tem como conferir: o evento de prestação em desacordo do tomador (739) e o prazo da substituição (563), que muda por estado.

### Escolhas

- O frete do CT-e anterior não é copiado na subcontratação: o valor contratado costuma ser outro.
- O complemento só de imposto não tem serviço nem parcela. O tomador e o percurso vêm preenchidos com os do original.
- O texto da substituição vai na observação do CT-e transmitido. O desktop só o gravava.
- Os títulos em aberto do CT-e substituído: decisão de 22/12/2026, cancelar com confirmação do usuário depois que a SEFAZ autoriza o substituto (`services/vendas/consulta_cte/substituido.js`, 033.03). O recebido e o com boleto registrado no banco ficam. O desktop não trata.

### Correções na transmissão

- `vTotDFe` vai sempre (rejeição 365) e, a partir de 2027, soma o IBS e a CBS.
- Substituto: a chave do original era lida como nota do SAX pelo `LIG_ID_NOTA` e podia sair a chave de outra nota.
- Subcontratação só com o CT-e anterior sai com o documento em `infOutros`, para não ser rejeitada pela 693.

## Etapa 6.3 entregue (22/12/2026)

CT-e em lote a partir das notas de saída do SAX. O desktop não tem este recurso: lá, cada CT-e é digitado.

- API: `services/vendas/cte_cadastro/lote.js` (regras puras) e `lote_notas.js` (banco); rotas `GET /consulta_cte/cadastro/lote/opcoes`, `GET .../lote/notas`, `POST .../lote/conferir` (simula, sem numerar nem gravar) e `POST .../lote/gerar` (um CT-e por chamada, pela mesma gravação do cadastro). Sem mudança no banco. Permissão 1065.01.
- Tela: `general/cte_consultation/lote_notas` ("Gerar das notas" na Consulta CT-e). Configuração, notas, conferência com frete e CFOP editáveis, geração um por vez com "Parar" e, no fim, a transmissão em lote que já existia.

### Uso medido nas bases de teste

Quase todo CT-e tem uma nota só, um único serviço e a data da nota. O frete é um percentual da carga (3% a 20%) ou um valor por tonelada. Por isso o padrão é um CT-e por nota, e as formas de frete são percentual da nota, percentual da carga, valor por unidade, valor fixo e total dividido.

### Escolhas

- **Nota repetida**: a nota que está num CT-e não cancelado nem denegado fica fora da lista e é recusada na geração (409), com as notas travadas na transação. No cadastro individual, só avisa: o redespacho e a substituição podem repetir a nota.
- **Quem paga**: pelo frete da nota (remetente no C e no R, destinatário nos demais). Frete por conta de terceiros pede o cliente.
- **Juntar notas**: opcional, do mesmo remetente, destinatário, pagador e modalidade de frete.
- **Unidade fora das do CT-e**: impede a geração, a menos que o usuário escolha a unidade que vai no lugar. A quantidade não é convertida.
- **CFOP**: escolhido pelos três últimos números; o primeiro sai do percurso.
- **Parcelas**: forma e tipo do cadastro de quem paga ou os escolhidos no lote. Faltando um deles, o CT-e fica de fora.
- **Total dividido**: proporcional ao valor da carga, com os centavos no último. Se um CT-e fica de fora, a parte dele não é redistribuída.
- Só CT-e normal, e série de numeração automática.

## Correções antecipadas (22/12/2026)

- **Unidade da carga na transmissão** (parte da decisão 7): `unidadeDaCarga` em `services/fiscal/sysnf/cte_payload.js` converte as siglas conhecidas na hora de montar o CT-e, sem mudar o que está gravado. As demais viram pendência com o que fazer. O desktop transmite qualquer unidade fora das seis do leiaute como M3, sem aviso. A quantidade não é convertida, por isso metro, M2, caixa e siglas de sentido incerto não têm equivalência automática. A escolha na tela fica para a etapa 6.1.
- **IBS/CBS na exclusão**: a exclusão do CT-e apaga também `cte_ibscbs`. A chave estrangeira dessa tabela aponta para `mvto_produtos`, e não para `cad_cte`, então o banco não apagava o registro. A troca da chave e os órfãos antigos ficam para o script da decisão 14.

## Defeitos do desktop que não devem ser copiados

- Ao importar a nota, o tomador é gravado como remetente (0) com o código do destinatário.
- A alteração confere só a primeira parcela recebida.
- Os títulos são gravados fora da transação do CT-e.
- O número é gerado sem trava, e dois usuários podem pegar o mesmo.
- A redução de base do ICMS nunca é gravada.
- O `vTotDFe` não soma o IBS e a CBS: a partir de 01/01/2027 a SEFAZ rejeita (365).
- O substituto exige um CT-e de anulação, que não existe mais no leiaute 4.00.
