# Estoque de abertura da CBS (F150) (etapa 5, entrega 4)

- Data: 23/12/2026. Situação: **decisões aprovadas em 23/12/2026; partes 1 a 3 feitas, com o arquivo bloqueado até o validador
  de 2027**.
- Fontes lidas no original: Nota Técnica EFD-Contribuições 013/2026 (anexos III, IV e V) e Decreto 12.955/2026, arts. 605 a
  613, com a redação do Decreto 13.194/2026. Base de testes consultada só para leitura.

## 1. Regras

| Assunto | O que vale | Fonte |
|---|---|---|
| O que é | Crédito presumido da CBS sobre o estoque existente em 01/01/2027. Não desconta PIS nem COFINS | Decreto, art. 605; art. 607, § 4º, III |
| Quem tem | (I) empresa no regime cumulativo em 31/12/2026; (II) qualquer regime, nos bens comprados com ST ou monofásicos das leis citadas; (III) regime misto, na parte sem crédito. Só no regime regular da CBS | art. 605 |
| Inventário | Feito em 31/12/2026, uma única vez, no Livro de Inventário e na EFD ICMS/IPI. Bens de terceiros ficam fora | arts. 606, 608 e 610; NT 13 |
| Valor | Custo de aquisição pelas regras do IRPJ, com nacionais e importados separados. Produto acabado e em processo: só a matéria-prima e a embalagem | art. 609 |
| O que fica fora | Compra de pessoa física; alíquota zero, isenção, suspensão ou não incidência; uso e consumo; imobilizado; imóveis; bens usados | art. 607 |
| Crédito | Mercado interno: 9,25% (1,65% e 7,6%). Importados: o PIS e a COFINS pagos na importação, sem o adicional do art. 8º, § 21, da Lei 10.865 | art. 607, § 3º |
| Prazo | Apropriar até 30/06/2027. Uso em 12 parcelas iguais, a partir do mês seguinte | art. 607, § 4º |
| Comprovação | Memória de cálculo por item e documentos, por 5 anos contados do primeiro mês de uso | art. 606, §§ 3º e 4º |
| Devolução | Antes da transmissão: soma na parcela sem direito (campo 04). Depois: ajuste no ambiente da CBS | NT 13, anexo III |

### No arquivo

- **F150** numa única escrituração, de janeiro a junho de 2027, transmitida em qualquer dia do próprio mês. Vale também no
  regime cumulativo (0110 = 2). Um registro por código da descrição do estoque (campo 13, agora obrigatório).
- Campos: total (03), sem direito (04), base (05 = 03 − 04), base mensal (06 = 05 ÷ 12), CST 50 a 56, alíquotas, valor mensal e
  conta contábil (opcional). A Receita multiplica o valor mensal por doze.
- Códigos do campo 13 (tabela "inicialmente prevista"): 1 cumulativo nacional; 2 cumulativo importado (21 por unidade); 3 misto
  nacional; 4 misto importado (41 por unidade); ST ou monofásico nacional: 5 medicamentos, 6 veículos, autopeças, pneus e
  câmaras, 7 motocicletas, 8 cigarros.
- **F159** só com processo judicial ou administrativo. **1980** é preenchido pelo validador: não gerar.

### Em aberto

1. **STF.** A decisão de 21/12/2026 manteve PIS e COFINS até 28/02/2027. Não localizei orientação da Receita sobre o efeito na
   data do estoque. O decreto e a nota continuam com 31/12/2026.
2. **Blocos M e 1.** A nota não diz se o F150 entra no M100 e no M500 em janeiro e fevereiro, quando ainda há apuração. No Guia
   1.34, da regra antiga (0,65% e 3%), ele entrava.
3. **Validador.** A versão de 2027, com F150 e F159, estava prevista para a segunda quinzena de dezembro [fonte secundária].
4. A tabela não tem código para cigarrilhas nem para importado com ST ou monofásico.

## 2. O que já existe

- Inventários do SAX Web (`inventarios`, `itens_inventario`): quantidade e custo por produto e empresa, com encerramento.
- Compras que cobrem o estoque, da mais nova para a mais antiga (`ressarcimento_st/leitura.js`, `lerCompras`): reaproveitável.
- XML das notas de entrada, com o CST de PIS e COFINS do fornecedor.
- Escritor, histórico, validação e tela do SPED PIS/COFINS. O leiaute 006 termina em 28/02/2027 e tem o F150 antigo.

## 3. Medição (base de testes, inventário de 31/12/2022)

| Medida | Resultado |
|---|---|
| Itens com quantidade | 391, no valor de R$ 654.709,15 |
| Com alguma compra antes da data | 367 |
| Compras cobrem toda a quantidade | 312 itens, R$ 460.781,34 (70% do valor) |
| Tipos sem direito (consumível, consumo, escritório, mão de obra, ferramenta) | 175 itens, R$ 85.137,68 |
| CST do PIS nas compras | 98 ou 99 com alíquota zero em 94% dos itens (6.347 de 6.747) |

Consequências:

- O CST da entrada **não** diz se o fornecedor vendeu com alíquota zero ou monofásico. A sugestão precisa vir do XML e do NCM.
- Parte do estoque não se liga a uma compra. O sistema não pode dar crédito a ela sozinho.
- A origem do cadastro (nacional ou estrangeira) não basta: importado comprado no Brasil é compra no mercado interno (9,25%). Só a
  compra com CFOP 3.xxx usa o valor pago na importação.
- O custo do inventário desconta PIS e COFINS quando a compra tem alíquota. No regime cumulativo, isso reduziria o valor do
  estoque: conferir e avisar.

## 4. Banco

Tabelas novas propostas (principal), pela raiz do CNPJ. Nenhuma tabela do desktop muda.

| Tabela | Conteúdo |
|---|---|
| `sped_contrib_estoque` | Um por CNPJ: data do estoque, mês do arquivo, situação (`ABERTO`, `FECHADO`), quem fechou e quando |
| `sped_contrib_estoque_filial` | Inventário usado em cada empresa. Único por estoque e filial |
| `sped_contrib_estoque_item` | Memória de cálculo: empresa, produto, quantidade, custo, valor, código do campo 13, valor sem direito e motivo, bases e alíquotas, nota de compra usada, origem da sugestão e se foi conferido |

- Sem chave estrangeira para `itens_inventario` nem para as notas: o desktop grava nelas. Os valores ficam copiados, porque a
  memória precisa durar 5 anos mesmo se o inventário for reaberto.
- Índices: raiz do CNPJ único no cabeçalho; estoque + filial + produto + origem da compra (mercado interno ou importação) único nos
  itens, porque o decreto pede os dois separados; situação e descrição para os filtros.
- `sped_contrib_leiaute`: vigência de 2027 com o F150 novo e o F159. O código da versão depende do validador.

## 5. Decisões

| Nº | Decisão | Recomendação |
|---|---|---|
| 1 | Onde fica | Tela própria: Contábil > SPED > Estoque de abertura da CBS, com as permissões 383.01 e 383.03 |
| 2 | De onde vem o estoque | Do inventário encerrado de 31/12/2026 de cada empresa do CNPJ. Sem ele, não calcula |
| 3 | Classificação | O sistema sugere por item, e o usuário confere e muda. Sugestão pelas compras que cobrem a quantidade, o XML e o NCM |
| 4 | Item sem prova da compra | Fica sem direito, com o motivo, até o usuário mudar |
| 5 | Tipos de produto | Entram matéria-prima, montagem, acabado e revenda. Os demais entram como sem direito |
| 6 | Produto acabado e em processo | O usuário informa o custo de matéria-prima e embalagem. O sistema sugere pela composição, quando houver |
| 7 | Importados | Só compra com CFOP 3.xxx, com o PIS e a COFINS pagos digitados ou lidos da nota. Alíquota por unidade (21 e 41) fica fora, com bloqueio |
| 8 | Lucro real | Só ST e monofásicos (códigos 5 a 8). Regime misto (3 e 4) só com escolha do usuário, item a item |
| 9 | Mês do arquivo | O usuário escolhe, de janeiro a junho de 2027, uma vez. Sugestão: março, depois do fim do PIS e da COFINS |
| 10 | Blocos M e 1 | O F150 não entra na apuração nem no saldo de créditos, até o validador mostrar o contrário |
| 11 | Fechamento | Fechar trava os itens e guarda a memória de cálculo, exportável em planilha e PDF. Reabrir só antes de marcar como transmitido |
| 12 | Devolução antes da transmissão | Lista as devoluções do estoque desde 01/01/2027 e sugere somar ao valor sem direito |
| 13 | Processo judicial (F159) | Fora |
| 14 | Liberação | Cálculo e conferência primeiro. O arquivo fica bloqueado até passar no validador de 2027 |

## 6. Partes da entrega

1. Banco, cálculo, classificação e testes.
2. Tela de conferência, fechamento, exportação e dados fictícios.
3. F150 no arquivo, com o leiaute de 2027, depois da nova versão do validador.
4. Post da wiki e novidade.

## 7. Parte 1: como ficou

Script `scripts_banco/script_sped_contrib_estoque.sql`. Código em `services/sped_contribuicoes/estoque_abertura/`:

| Arquivo | O que faz |
|---|---|
| `regras.js` | Sem banco: NCM das leis, direito de cada compra, cobertura do estoque, linhas do item e totais do F150 |
| `leitura.js` | Só SELECT: inventário, produtos, compras, XML, devoluções e estrutura |
| `index.js` | `calcular`, `conferirItens`, `somarDevolucoes`, `fechar`, `reabrir` e `consultar`, com permissão por empresa e log |

- **Cobertura:** compras da própria empresa, da mais nova para a mais antiga; o que faltar sai da sobra das outras empresas do
  mesmo CNPJ (mercadoria transferida). O que voltou ao fornecedor sai da compra referenciada.
- **CST:** vale o do XML; sem ele, o da entrada, se disser algo (98 e 99 não dizem). Fornecedor do Simples conta como tributado.
- **Monofásico:** precisa do CST e do NCM. Só o NCM não dá crédito: a descrição é sugerida e o valor espera a conferência.
  Perfumaria (Lei 10.147, art. 1º, I, b), códigos com "Ex" e os do Anexo II da Lei 10.485 vão sempre para conferir.
- **Importado:** o valor pago vai na proporção da quantidade em estoque, com a COFINS limitada a 9,65%. Sempre para conferir.
- **Calcular de novo** mantém o que foi conferido, se a quantidade, o custo e o regime não mudaram. As devoluções dos itens
  recalculados precisam ser somadas de novo.
- **Total:** segue as contas do F150 (1/12 arredondado, vezes a alíquota, vezes 12), então difere em centavos da soma dos itens.

Medição com o cálculo pronto (mesmo inventário de 2022, só leitura, menos de 2 segundos):

| Regime simulado | Resultado |
|---|---|
| Cumulativo | R$ 4.670,10 com direito sem ninguém conferir; 190 itens (R$ 559.770,43) para conferir |
| Não cumulativo | Nenhum crédito; 1 item para conferir |

O valor baixo no cumulativo vem dessa base: as notas de entrada de 2021 e 2022 não têm o XML guardado e a entrada foi lançada com CST
98 e 99. Quem guarda o XML das compras confere muito menos. Por isso a tela confere em lote.

## Parte 2: rotas e tela

- Script gravado na `versao_script_sax` como 4.5.0.8, em 23/12/2026.
- Rotas em `/contabil_sped_estoque_abertura` (`routes/contabil/sped_estoque_abertura.js`), todas com a permissão 383.01. A leitura para a
  tela fica em `consulta.js`; colunas e filtro avançado, em `controllers/contabil/sped_estoque_abertura_filtros.js`.
- Tela em Contábil > SPED > Estoque de abertura da CBS (`accounting/sped_opening_stock`): escolha do CNPJ, totais por descrição,
  conferência de um item, dos selecionados ou de todos os filtrados (até 5.000), devoluções, fechamento e histórico.
- Exportação dos itens e da memória de cálculo (uma linha por nota de compra), em planilha e PDF. A memória mostra o direito pela
  nota; a decisão de quem conferiu está na situação, no motivo e na observação do item.
- **Calcular de novo** avisa quando havia devoluções somadas em itens refeitos, e a janela de fechar mostra o total devolvido.
- NCM 8507.10.00 da Lei 10.485 virou 8507.10.10 e 8507.10.90: esses códigos vão para conferir.
- Dados fictícios em `demo/dados/estoque_abertura_cbs.js` (empresas 33 e 34, lucro presumido).

## Parte 3: F150 no arquivo (24/12/2026)

Pronto e bloqueado (decisão 14). Em 24/12/2026 o validador publicado era o 6.2.1 (16/12/2026), sem o F150 de 2027.

- `estoque_abertura/f150.js` lê o estoque fechado para o mês e monta o F150 no F010 da matriz, depois do F130, também no lucro
  presumido. Entra depois da apuração: não vai para os blocos M e 1 (decisão 10).
- **Bloqueio:** enquanto `sped_contrib_leiaute` não tiver o F150, o mês escolhido no fechamento não gera arquivo. Os outros meses não
  mudam. Estoque previsto para o mês e ainda aberto só avisa.
- **Leiaute:** os 14 campos da nota técnica estão em `leiaute/f150_2027.json`, fora do banco. Os testes usam `leiaute.comEstoque`.
- **Transmitido:** marcar o arquivo como transmitido grava `DATA_TRANSMISSAO` no estoque, que não reabre mais. Se o estoque foi reaberto
  depois da geração, a marcação é recusada (409).
- **Totais da tela:** usam as mesmas contas do arquivo (`regras.partesDoArquivo`). Nos importados mudam centavos.

### A confirmar com o contador

| Assunto | Como ficou | Por quê |
|---|---|---|
| Base dos importados | Valor pago ÷ alíquotas. A diferença até o valor do estoque vai no campo 04 | O crédito é o valor pago, mas o campo 09 tem de ser base × alíquota |
| Base dos importados maior que o estoque | Bloqueia | O campo 04 ficaria negativo |
| Alíquotas de importação diferentes | Um registro por par de alíquotas | O registro só tem uma alíquota de cada |
| CST | 50 em todos | A nota aceita de 50 a 56 e não diz qual usar |
| Conta contábil (campo 14) | Vazia | É opcional |

### Para liberar, quando o validador de 2027 sair

1. Conferir os campos e o código da versão do leiaute (`COD_VER`). A nota técnica não informa um código novo.
2. Passar o F150 de `f150_2027.json` para `registros.json`, gerar o script (`scripts/sped_contrib_leiaute_sql.js`) e aplicar.
3. Março a junho: a vigência termina em 28/02/2027. Definir a do arquivo só com o F150 e o que mais ele leva nesses meses.
4. Passar um arquivo do demo no validador e ver se o F150 entra nos blocos M.
