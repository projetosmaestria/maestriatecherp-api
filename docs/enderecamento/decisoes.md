# Endereçamento (Endereços, Áreas e Setores de endereçamento) — decisões aprovadas em 20/11/2026

Levantamento, respostas e medição da Grupar (dp_) em `levantamento.md` (seções 5, 8 e 9). Aprovadas as 19 decisões
recomendadas:

1. Manter o modelo do SAX Web; o WMS do desktop (581–586) fica só no desktop (ninguém usa).
2. Permissões novas: 1039 Endereços (01 Consultar, 02 Novo, 03 Alterar, 04 Excluir, 05 Relatórios e etiquetas,
   06 Vincular produtos, 07 Reposição), 1040 Áreas de endereçamento (01–05), 1041 Setores de endereçamento (01–05),
   no menu perto da 053; também no PERMISSOES.xml e no TRV do desktop.
3. Empresa derivada do setor de estoque da área (área → setor → endereço); combinação incoerente → 422.
4. Visibilidade pelas empresas liberadas (filiais.condicao) em tudo; leitura de empresa não liberada → 404.
5. Unicidade: nome do endereço por empresa (sem diferenciar maiúsculas), área por setor de estoque, setor por área,
   (endereço, produto) no vínculo. Chave única só sem repetidos (Grupar tem 2 pares de nomes: lista e não cria).
6. Exclusão bloqueada (409, tudo ou nada) por filhos, produtos ou reposição; caminho: inativar. Corrigir o uso errado
   de enderecamento.id_setor em controllers/compra/setor.js.
7. Inativos somem das buscas, da separação e do QR Code; inativar área/setor não inativa os filhos.
8. Colunas e filtro avançado nas três telas (contagens; em Endereços também produto vinculado e tem reposição).
9. Endereços com prévia e Mais ações (produtos neste endereço, vincular, pedir reposição, etiqueta, abrir área/setor);
   Áreas e Setores com "endereços desta área / deste setor".
10. Vínculo de produtos como seção do formulário do endereço, em transação, mínimo e máximo decimais; "Endereços do
    produto" em Produtos. **Endereço principal** por produto e setor de estoque (resposta 4): é o mostrado na
    separação; sem principal, o primeiro pelo nome.
11. LOCAL_PRODUTO continua preenchido pelo endereço principal, com histórico em prod_setor_historico e limite de 200
    caracteres; sem endereço no setor, mantém o texto digitado no desktop (Grupar: 10.763 preenchidos).
12. Reposição: um pedido pendente por produto e endereço, grava quem pediu e quem finalizou; só aviso (resposta 6);
    a tela antiga de requisições sai.
13. Separação no app mostra o endereço do setor/empresa do pedido; QR Code pelo código exato.
14. Etiqueta de endereço no configurador (seta só na etiqueta, resposta 5) e exportação XLSX/CSV/PDF.
15. Script script_enderecamento.sql: cria tabelas e índices, mínimo/máximo decimais, colunas da reposição, ativo 'S'
    no setor, endereço principal, empresa do endereço pela área (Grupar: 42 com 127 → 1), setor de outra área → NULL
    (3), órfãos → NULL, fim do sync({ alter: true }); também na versao_script_sax.
16. Nenhum parâmetro novo.
17. Auditoria e histórico nas três telas e no vínculo; tabelas em UserLog::CADASTROS.
18. Celular no padrão; no app, permissões e mensagens 422/409.
19. Wiki: três posts do SAX Web e saxapp-enderecamento.

Etapas: 1) banco e API; 2) telas web; 3) LOCAL_PRODUTO e separação; 4) etiquetas; 5) aplicativo; 6) wiki, demo, artefato.

## Etapa 3: LOCAL_PRODUTO e separação (regras implementadas, 20/11/2026)

Rotina única: `services/enderecamento/local_produto.js` (sempre na transação de quem grava).

- **Endereço do produto no setor de estoque**: só endereços ativos cuja área é do setor (na separação, também da empresa
  do pedido; pedido sem setor filtra só pela empresa); vale o principal, sem principal o primeiro pelo nome em ordem
  natural (A1-2 antes de A1-10). A separação do aplicativo (`GET /movimento_pro_orca/produtos-app/:pedido`) devolve esse
  endereço em `enderecamento_nome`/`enderecamento_codigo` (null sem endereço) e `enderecamento_qtd`, e ordena por ele.
- **LOCAL_PRODUTO**: recebe o nome do endereço escolhido (até 200 caracteres), em todas as linhas do produto no setor;
  linha que não existe é criada zerada com a unidade de entrada (como o desktop). Histórico em `prod_setor_historico`
  como `CadLocalProduto.pas` (SETOR_ID, PRODUTO_ID, VENDEDOR_ID, LOCAL_ANTERIOR, LOCAL_ATUAL, data e hora locais), só
  quando o texto muda.
- **Quando recalcula**: produtos incluídos, retirados ou com o principal trocado (`POST /vinculo_prod_enderecamento/sync`,
  `PUT /principal`, `DELETE /:id`) e todos os produtos do endereço renomeado, ativado ou inativado (`PUT /enderecamento/:id`).
  Mudar só mínimo/máximo ou a seta não mexe no local.
- **Sem endereço ativo no setor**: mantém o texto gravado (digitado no desktop). Exceção (aprovada em 20/11/2026): se o
  produto ficou sem endereço por causa da gravação (retirado do endereço, endereço inativado) e o texto gravado é
  exatamente o nome desse endereço (sem espaços nas pontas, sem diferenciar maiúsculas), o local fica vazio (''), com
  histórico. Texto manual diferente continua. Endereço com produtos não é excluído (409), então a exclusão não entra aqui.
- **Rota `/prod_setor`**: `POST` e `PUT` exigem a 009.42 (Altera Local do Produto; 403 com o caminho) e gravam o local
  pela rotina, com histórico. `GET /prod_setor/saldos?setor=&produtos=` devolve o saldo de cada produto no setor (0 sem
  linha, sem 404), usado pela tela de Endereços.

### Recálculo geral (uma vez, junto com a publicação)

O vínculo antigo gravava os nomes de todos os endereços unidos por " / " e a rotina nova só corrige o que é tocado
depois. Na publicação, rode na base do cliente (Grupar: `dp`), depois de backup de `prod_setor`:

```bash
node scripts/recalcular_local_produto.js dp --host=<ip> --porta=<porta>                 # simular (padrão): quantos e exemplos antes → depois
node scripts/recalcular_local_produto.js dp --host=<ip> --porta=<porta> --setor=3       # só um setor de estoque
node scripts/recalcular_local_produto.js dp --host=<ip> --porta=<porta> --gravar --usuario=<colaborador>
```

- Usa a rotina única por setor de estoque (uma transação por setor) e grava o histórico com o colaborador de `--usuario`
  (o desktop só mostra o histórico de um colaborador existente). Só produtos com endereço ativo no setor; os demais
  ficam como estão (no recálculo não há "endereço que saiu", então nenhum texto é apagado). Rodar de novo não muda nada.
- Banco: `<prefixo>_principal`/`_publico` em `--host`/`--porta` (padrão `DB_LOCAL_HOST` ou `DB_HOST` e `DB_PORT` do
  `.env`), com `DB_USER`/`DB_PASSWORD` do `.env`. `--exemplos=N` muda quantos exemplos aparecem por setor (padrão 10).
- Demo (20/11/2026): simulou 12 produtos em 3 setores (inclusive 1 linha a criar), gravou 12 com histórico e a segunda
  simulação deu 0 a corrigir; os dados do demo foram restaurados depois do teste.

## Etapa 4: etiquetas de endereço (decisão 14, implementada em 20/11/2026)

- **Origem nova "Endereço do estoque" (`ENDERECO`) no configurador de etiquetas** (`services/etiquetas`), no mesmo molde
  de pedido, faturamento e caixa: uma etiqueta por endereço (unidade `DOCUMENTO`, × cópias). Variáveis (grupo
  "Endereço"): `endereco.codigo` (o que o aplicativo lê no QR Code, por `codigo_qr`), `endereco.nome`, `endereco.area`,
  `endereco.setor` (setor de endereçamento), `endereco.area_setor`, `endereco.setor_estoque`, `endereco.empresa` (nome
  pelo parâmetro EXIBIR_NOME_FILIAL, como a tela), `endereco.empresa_codigo`, `endereco.seta` (texto: "Cima e direita")
  e `endereco.seta_codigo` (C, B, D, E, CD, CE, BD, BE); mais o grupo Empresa, os textos digitados e os gerais.
- **Elemento novo `seta` no layout** (vale em qualquer origem): `valor` com a direção fixa ou `{endereco.seta_codigo}`;
  o PDF desenha um polígono vetorial centrado na caixa, girado C 0°, CD 45°, D 90°, BD 135°, B 180°, BE 225°, E 270°,
  CE 315° (na diagonal 80% do tamanho, para a ponta não ser cortada). Endereço sem seta: nada é desenhado; direção
  desconhecida: aviso na geração. O editor do configurador ganhou o botão "Seta" e o mesmo desenho no SVG.
- **Modelo pronto do sistema** `ENDERECO_ESTOQUE_100X50` (rolo 100 × 50, padrão da origem): nome grande, área / setor,
  setor de estoque, seta, empresa e QR Code com o código (+ "Cód. n"). Semente regenerada em
  `scripts_banco/script_etiquetas.sql` (só um INSERT/UPDATE reexecutável, sem mudança de estrutura: `ORIGEM` já é
  `varchar(20)`). Aplicada só no demo; nos clientes entra quando o script de etiquetas for reaplicado.
- **Impressão na tela de Endereços**: "Imprimir etiqueta" em Mais ações (linha e prévia) e o botão "Imprimir etiquetas"
  na barra da grid (marcados ou, sem marcados, os filtrados na ordem da grid). `POST /enderecamento/etiquetas` com
  **1039.05** (403 com o caminho; o `POST /etiquetas/gerar` com origem `ENDERECO` também exige a 1039.05). Até **500
  endereços por vez** (o limite de documentos da geração de etiquetas). Só empresas liberadas (outra empresa: 404 na
  geração). **Inativos não são impressos** (decisão 7): marcados inativos ficam de fora com o aviso "n endereço(s)
  inativo(s) não foi/foram impresso(s)"; nos filtrados só os ativos entram e o aviso diz quantos ficaram de fora; todos
  inativos: 422. Cada emissão fica no histórico das etiquetas (`etiqueta_emissao`, origem `ENDERECO`).
- Testes: `test/etiquetas/endereco.test.js` e `test/estoque/enderecamento_etiquetas.test.js`. Demo: PDF com 2–5
  endereços (com e sem seta, um inativo), filtrados, só inativos (422), código inexistente (404) e o colaborador 3 (403).

## Etapa 5: aplicativo (implementada em 20/11/2026, sem commit)

Repositório `saxweb-aplicativo`. Regras só na API; o aplicativo monta o que vai e mostra o que volta.

- **Serviço único** `lib/services/compras/enderecamento.dart`: códigos e caminhos das permissões 1039–1041 (mesmo texto
  de `middlewares/permissao_enderecamento.js`), leitura do QR Code, corpo do endereço e do sync, pendências de mínimo e
  máximo, texto da reposição, endereço da separação ("+N") e ordem natural. Telas em
  `lib/screens/compras/enderecamento/`, com `enderecamento_acesso.dart` (Acesso Negado, abrir tela só com permissão,
  menu lateral comum e erro da API sem repetir os itens de `erros`/`bloqueados`).
- **QR Code pelo código exato**: `GET /enderecamento?codigo_qr=<lido>` (só ativos; etiquetas antigas com o nome também
  valem). Sem resultado e código numérico, `GET /enderecamento/:codigo` explica o motivo: inativo → "O endereço … está
  inativo"; 404 (não existe ou empresa não liberada) → "Endereço … não encontrado". Vale no leitor e na tela de produtos
  do endereço. A busca de endereços dos produtos manda `ativo=S`.
- **Contrato novo**: listas lidas como `{ data, total }` (ou lista); reposição com `situacao=todas` (antes eram duas
  chamadas) e "Pedida por … em …" / "Finalizada por … em …". O formulário do endereço manda só `nome`, `id_setor`,
  `seta` e `ativo` (área e empresa vêm do setor, mostradas abaixo do campo; a área virou filtro dos setores; só setores
  ativos, mais o atual). Área e setor deixaram de mandar empresa divergente (o setor não manda mais `filial_id`).
  Seta no formulário do endereço.
- **Produtos do endereço**: gravados pelo `POST /vinculo_prod_enderecamento/sync` com a lista inteira, mínimo e máximo
  decimais (vírgula; antes eram inteiros e quebravam com valor decimal vindo da API) e `principal` S/N. Estrela no
  cartão marca/desmarca o principal (o aviso da API de "deixou de ser principal no endereço …" aparece ao gravar).
  Mínimo e máximo sempre editáveis; com a área exigindo, só os incluídos ou alterados nesta edição precisam dos dois
  (como a API). "Consultar por produto" mostra o principal e o mínimo/máximo.
- **Permissões** (decisão 18): a falta não oculta nada; o toque mostra "Acesso Negado" com o caminho. Lista de
  endereços 1039.01; produtos do endereço, leitor e "Vínculos de produtos" 1039.01 ou 1039.06; reposição (lista)
  1039.01 ou 1039.07; novo/alterar endereço 1039.02/.03; gravar produtos 1039.06; pedir/finalizar reposição 1039.07;
  áreas 1040.01/.02/.03; setores 1041.01/.02/.03. A API confere de novo; 403/409/422 aparecem pelo diálogo de erro
  (`ApiClient.mostrarErro`) sem repetir a lista na mensagem, e os dados ficam na tela.
- **Separação**: mostra `enderecamento_nome` com "+N" quando `enderecamento_qtd` > 1 (N = outros endereços ativos);
  a ordem do aplicativo passou a ser a natural da API (antes reordenava por texto, A1-10 antes de A1-2).
- Fora do escopo do aplicativo (ficam no SAX Web): excluir endereço/área/setor, etiquetas e exportação.
- Testes: `test/enderecamento_test.dart` (17: regras do serviço, QR com MockClient, Acesso Negado, formulário com
  pendências e 422, produtos com principal e 409). Conferido contra a API demo (3030): QR exato, nome antigo, inativo,
  inexistente e "A1" (o LIKE antigo acharia); sync sem mudança (supervisor) e 403 com o caminho para o Rafael (3);
  `{ data, total }` de áreas/setores; reposição `todas`; 422 do endereço. O sync sem mudança gravou uma linha de
  auditoria no `demo_xlog`.
- Post `saxapp-enderecamento` (rascunho, não publicado) e prints do demo no scratchpad da sessão.
