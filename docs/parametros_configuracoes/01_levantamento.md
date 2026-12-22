# Telas de Configurações > Configurações — levantamento do desktop e decisões do SAX Web

Itens do grupo Configurações do menu do SAX desktop (u_menuconfiguracao.pas) que faltavam no SAX Web. Nenhum mudou a
estrutura do banco.

| Desktop | SAX Web | API | Permissão |
|---|---|---|---|
| Declaração CSLL/PIS-Pasep (ConfigDeclaracao.pas) | `param/declaration_text` | `/textos_empresa/declaracao` | 099.01 |
| Recibo (ConfigRecibo.pas) | `param/receipt_text` | `/textos_empresa/recibo` | 326.01 |
| Termo de abertura/encerramento (ConfigTermo.pas) | `param/fiscal_term_text` | `/textos_empresa/termo` | 334.01 |
| Holerite (ConfigHolerite.pas) | `param/payslip_text` | `/textos_empresa/holerite` | 140.01 |
| Índice financeiro (Indice.pas) | `param/product_index` | `/indice_produtos` | 066.01 |
| Notificação de tarefas (u_consultaConfiguracaoNotificacaoTarefa.pas) | `param/task_notifications` | `/notificacao_tarefa` | 412.01 |
| Etiquetas (TiposEtiquetas.pas) | `param/label_models` (já existia) | `/etiquetas` | 085 |
| Configuração Modelo de Email (u_consultaConfiguracaoModelosEmail.pas) | `general/sales_management/modelos` (já existia) | `/gestao_vendas/modelos` | 484 |

O desktop só tem a função Acessar nas seis primeiras: quem acessa também altera. A Configuração de e-mail ganhou uma
entrada no menu Parâmetros.

## 1. Textos por empresa (declaração, recibo, termo e holerite)

- Colunas de `principal.empresas`, uma linha por empresa: CONFIG_DECLAR/FORMA_DECLAR, CONFIG_RECIBO/FORMA_RECIBO/RAZAO_RECIBO,
  CONFIG_TERMO/FORMA_TERMO e CONFIG_HOLERITE/FORMA_HOLERITE. Forma: H (HTML) ou M (matricial).
- Blob em Windows-1252, com `"` gravado como `¤` e `\` como `¥`, e quebra de linha CR LF (o editor do desktop não reconhece
  só LF). Há bases com o texto em UTF-8: a leitura aceita os dois. Limite de 64 KB.
- Um serviço só (`services/parametro/textos_empresa/`): `regras.js` (tags e gravação), `tags.js` (listas do desktop com
  exemplos), `modelos.js` (textos sugeridos), `valores.js` (dados reais) e `index.js` (banco, prévia e montagem). Na web,
  `Company_text_base.php` e uma classe por documento.
- Tag `»XX[nnn]`: 000 = informação inteira; nnn = largura exata, com valores e códigos à direita. No texto matricial, os
  espaços que completam a tag saem com ela.
- Texto vazio volta ao padrão. O desktop obriga o texto do holerite; no SAX Web ele pode ser apagado, porque a impressão tem
  o texto sugerido.
- IMP_HOLERITE (impressora matricial da máquina) não é alterado: só faz sentido no desktop. Os comandos da impressora
  (`»»[LCON]` e outros) e `»K2` saem em branco no PDF.

Corrigido em relação ao desktop:

- com largura definida e sem os espaços depois da tag, o desktop apaga o texto seguinte; aqui ele é preservado;
- a lista do holerite traz `»c9` em minúscula, que o desktop nunca troca; aqui a letra não importa.

## 2. Onde os textos são usados

- **Declaração**: Gerenciador de faturamentos (033.18). A montagem que já existia não tratava o `[nnn]` (o `[000]` ficava no
  PDF), não escapava os dados no HTML nem lia os acentos em Windows-1252. Agora usa o mesmo serviço.
- **Recibo**: Emissão de recibo (071.01). Com texto na empresa, "Usar o recibo configurado" vem marcado; desmarcado, sai o
  modelo padrão. `GET /recibo_avulso/modelo` e `POST /recibo_avulso/documento`.
- **Termo**: Termos abertura/encerramento (067.01), que já lia CONFIG_TERMO. Um modelo de termo em Modelos de documentos vale
  no lugar dele.
- **Holerite**: ação nova "Imprimir o holerite" em Holerites (138.01), `GET /holerite/:id/impressao?empresa=`. O holerite não
  guarda a empresa, então a tela pergunta e sugere a do título gerado. Sem texto configurado, usa o sugerido. Nenhuma
  impressão do desktop encontrada nos fontes usa este texto.
- O PDF sai de `App\Libraries\TextoConfigurado` (saxweb3.0): sem scripts, eventos ou recursos externos.

## 3. Índice dos produtos indexados

- `principal.parametros.INDICE` (decimal 11,7), um para todas as empresas; grava com três casas, como o desktop.
- Multiplica custos e preços dos produtos com `cad_prod.INDEXADO = 'S'`. Zero vale 1 (sem correção).
- Não é o cadastro de Financeiro > Índice financeiro (tabelas indice_financeiro e item_indice_financeiro), por isso o nome
  da tela mudou. A permissão 066 é a mesma nos dois, como no desktop.
- A confirmação mostra o valor antigo, o novo e quantos produtos são indexados.

## 4. Notificação de tarefas

- `principal.configuracao_notificacao_tarefa` (ID, DESCRICAO, FORMATO, CONFIGURACAO). Algumas bases antigas não têm a tabela:
  a API responde 409 pedindo a atualização do banco.
- Tags de três caracteres (`»A00[000]`). A prévia do desktop sai em branco (usa as tags do modelo de e-mail); aqui funciona.
- O e-mail é enviado pelo CRM do desktop (uLoteTarefaUtils.pas). O SAX Web ainda não tem os lotes de tarefas.
- No envio, o desktop troca `»A05` duas vezes e nunca a `»A06` (data do cadastro), que chega ao destinatário como foi digitada.
  A correção é no desktop.

## Testes

- `test/parametro/textos_empresa.test.js`: 403 de cada rota, codificação, tags, gravação, índice, notificações e impressão.
- Dados do demo: `demo/dados/textos_documentos.js`.
