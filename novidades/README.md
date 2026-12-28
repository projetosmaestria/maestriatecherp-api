# Novidades da Xkey

Cada pasta aqui é uma novidade do SAX Web que aparece em modal para **todas as empresas** quando o usuário entra no
módulo dela (regras no `CLAUDE.md`, seção "Novidades"; código em `services/geral/novidade.js`).

- **Entra:** funcionalidade, tela ou recurso novo.
- **Não entra:** correção, ajuste de layout ou mudança interna.

## Formato

```
novidades/
  2026-12-02-novidades-do-sistema/        <- AAAA-MM-DD (dia da entrega) + assunto em minúsculas com hífens
    novidade.json
    1.png                                  <- de 1 a 3 prints (PNG, JPG, WebP ou GIF, até 2 MB cada)
    2.png
```

`novidade.json` (UTF-8):

```json
{
  "titulo": "Novidades do sistema",
  "descricao": "O que é, para que serve e onde fica (menu > tela). Quebras de linha com \\n.",
  "modulo": 11,
  "data_inicio": "2026-12-02",
  "data_fim": "2027-01-01",
  "link_wiki": "https://wiki.xkey.com.br/...",
  "imagens": ["1.png", "2.png"]
}
```

| Campo | Regra |
|---|---|
| `titulo` | Obrigatório, até 120 caracteres. |
| `descricao` | Obrigatório, até 4.000 caracteres, texto simples (sem HTML). Diga o que é e onde fica. |
| `modulo` | Módulo do menu do SAX Web em que o modal aparece: 1 Venda e Faturamento, 2 Compra e Estoque, 3 Financeiro, 4 Contábil e Escrita, 5 Pedagogia, 6 CRM, 7 Gerenciamento de Projetos, 8 Imobiliária, 9 PPCP, 10 Editora, 11 Parâmetros e Configurações, 13 Shopping (só aparece na empresa com o módulo liberado), 14 BI, 0 todos. |
| `data_inicio` e `data_fim` | Obrigatórias (`AAAA-MM-DD`). Aparece de `data_inicio` até `data_fim`, inclusive. No dia seguinte ao fim já não aparece. Padrão: o dia da entrega e 30 dias depois. |
| `link_wiki` | O post da wiki da tela, se existir (`https://...`). Senão, `""`. |
| `imagens` | De 1 a 3 arquivos da própria pasta, na ordem de exibição. Prints da tela real no ambiente demo (`api/demo`), sem dados de cliente. |

## Como chega às empresas

- Ao abrir cada empresa, a API copia para a tabela `novidade` do banco público as pastas que mudaram. A versão de cada pasta é o MD5 dos arquivos. Essas novidades ficam com origem `X` e na tela Parâmetros e Configurações > Novidades são só para consulta.
- Pasta removida: a novidade fica inativa no banco.
- Alterar o texto, as datas ou os prints regrava a novidade, mas não volta a mostrá-la a quem já viu. Para mostrar de novo, crie outra pasta.

O teste `test/geral/novidade_catalogo.test.js` (no `npm test`) reprova a entrega se alguma pasta estiver fora do padrão.
