# Mala direta de clientes — levantamento do desktop e decisões do SAX Web

Tela do desktop: `TForm_EtiqClientes` (`Forms And Units/_Shared/EtiqClientes.pas`), menu Utilitários > Etiquetas >
Clientes, permissão **086.01** (Acessar), nas abas Venda e Faturamento e Financeiro.

No SAX Web:

- API: `GET /mala_direta/clientes` (listagem) e `GET /mala_direta/clientes/opcoes` (controllers/mala_direta/clientes.js,
  services/mala_direta/clientes/);
- etiquetas: `POST /etiquetas/gerar` com a origem **CLIENTE** do motor de etiquetas (docs/etiquetas/02_fase1_api.md);
- tela: Parâmetros > Etiquetas > Clientes (mala direta), no saxweb3.0.

## 1. O que o desktop faz

| Parte | Desktop |
|---|---|
| Filtros | cliente (Enter acrescenta só ele à grid), código de/até, vendedor, rede/grupo, forma de pagamento, atividades (lista com "000 - sem atividade"), regiões/sub-regiões (lista com "000 - sem sub-região"), aniversário (dia/mês de/até), ativo (todos/sim/não), pessoa (todas/física/jurídica), cidade, estado, clientes ou sócios, só contatos, nunca faturou, comprou após / não comprou após uma data, ordem (código, nome, estado+cidade+nome) |
| Endereço | principal, cobrança ou entrega; cobrança/entrega só quando a rua do endereço escolhido está preenchida (senão o principal) |
| Grid | marcação, código, nome, apelido, cópias (1), quantidade (1), dados adicionais 1–3 (digitados), contato (cli_cont SEQUENCIA = 1), CPF/CNPJ, RG/IE, endereço com número, complemento, bairro, CEP, cidade - UF, país, telefone comercial, vendedor (código, nome, apelido), sócio e nascimento do sócio, nascimento do cliente; total de registros |
| Impressão | configuração `tipos_etiq` (tipo cliente) em Matricial, Texto, HTML ou Canvas, com as variáveis »A0…»C0 e o número de colunas; cópias por linha; submenu FastReport |

Variáveis do desktop e a chave no SAX Web:

| Desktop | SAX Web | Desktop | SAX Web |
|---|---|---|---|
| A0 código | `cliente.codigo` | B0 telefone | `cliente.telefone` |
| A1 nome | `cliente.nome` | B1 vendedor (código) | `cliente.vendedor_codigo` |
| A2 apelido | `cliente.apelido` | B2 vendedor (nome) | `cliente.vendedor` |
| A3 contato | `cliente.contato` | B3 vendedor (apelido) | `cliente.vendedor_apelido` |
| A4 CPF/CNPJ | `cliente.documento` | B4 quantidade | `mala.quantidade` |
| A5 RG/IE | `cliente.ie_rg` | B5–B7 dados adicionais | `mala.dados1` … `mala.dados3` |
| A6 endereço | `cliente.endereco_numero` | B8 sócio | `socio.nome` |
| A7 bairro | `cliente.bairro` | B9 nascimento do sócio | `socio.nascimento` |
| A8 CEP | `cliente.cep` | C0 complemento | `cliente.complemento` |
| A9 cidade - UF | `cliente.cidade_uf` | P0 país | `cliente.pais` |

Novas no SAX Web: rua, número, endereço completo, cidade e UF separadas, telefones residencial e celular, e-mail,
nascimento do cliente, CPF do sócio, mais os grupos Empresa, Textos digitados e Outros do motor de etiquetas.

## 2. Defeitos do desktop corrigidos

| Desktop | SAX Web |
|---|---|
| SQL montado por concatenação; cidade e estado entre aspas (cidade com apóstrofo quebrava a consulta) | todos os valores como parâmetros |
| Forma de pagamento filtrava por `cfp.FORMA_PAGAMENTO_ID`, mas a consulta da grid não juntava `cliente_formas_pagamento` (erro de SQL) | `EXISTS` em `cliente_formas_pagamento` |
| "Comprou após" juntava `cad_nf` sem `CLI_FOR = 'C'` (nota de fornecedor com o mesmo código contava) e repetia o cliente | `EXISTS` só com notas de cliente |
| "Não comprou após" lia os clientes que compraram depois e montava um `NOT IN (1, 2, 3, …)` com todos os códigos no texto do SQL; dependia também de `ULTIMA_COMPRA` | já comprou até a data (`EXISTS`) e nenhuma nota depois (`NOT EXISTS`), com notas de cliente |
| Aniversário de 15/12 a 15/01 não achava ninguém (mês/dia comparados sem virar o ano); data vazia (0000-00-00) entrava como 30/12/1899 | vira o ano; data vazia fica de fora |
| Listas de atividades e sub-regiões pelos 3 primeiros caracteres do item (código com mais de 3 dígitos era cortado) | códigos inteiros |
| Contato pela `SEQUENCIA = 1` (cliente sem a sequência 1 ficava sem contato) | o de sequência 1 ou, na falta, o primeiro |
| País pelo código; sem código, em branco | código 1058 ou vazio = Brasil; os demais pelo nome em `paises` |

## 3. Decisões

1. **A etiqueta sai pelo motor de etiquetas** (origem CLIENTE, unidade DOCUMENTO): modelos em mm configurados em
   Configurações de etiquetas, PDF, posição inicial, histórico em `xlog.etiqueta_emissao`. Os formatos Matricial/Texto/HTML/Canvas
   e o submenu FastReport do desktop não foram trazidos (o PDF cobre a impressão em folha e em rolo).
2. **Modelo pronto** "Mala direta - Pimaco 6180" (30 por folha Carta), padrão da origem; o cliente copia e ajusta.
3. **Cópias, quantidade e dados adicionais** continuam digitados por linha na grid (vão em `registros` da geração).
4. **Sócios**: um registro por sócio com nome; o `id` da linha é o de `cli_socios` e a geração recebe
   `mala_direta.tipo = SOCIOS`. Só pessoa jurídica (como o desktop).
5. **Empresa** das variáveis `empresa.*`: a escolhida na geração ou a do modelo; sem nenhuma, a primeira liberada ao usuário.
   Cliente não pertence a uma empresa: a listagem não filtra por empresa.
6. **Limites**: a listagem traz até 5.000 registros (avisa para refinar); a geração aceita até 2.000 clientes (o limite de
   etiquetas por PDF), contra 500 documentos das demais origens.
7. **Busca por texto** (nome, apelido, CPF/CNPJ) acrescentada aos filtros do desktop.
8. Valores dos filtros legíveis: `PRINCIPAL | COBRANCA | ENTREGA`, `CLIENTES | SOCIOS`, `TODAS | FISICA | JURIDICA`,
   `TODOS | COMPROU_APOS | NAO_COMPROU_APOS`, `CODIGO | NOME | CIDADE`; ativo `TODOS | S | N`.
