# Implantação de cliente novo (init de empresas)

Rota que cria a base de um cliente novo no SAX: os bancos do prefixo informado, a empresa na tabela `empresas`, o supervisor e os
cadastros iniciais do pacote contratado. É chamada pelo portal de chamados (`app-chamados`), não por usuário do SAX Web.

Código: `services/implantacao/` (lógica), `controllers/geral/implantacao.js` e `routes/geral/implantacao.js` (rota),
`implantacao/` (pacote da base modelo e linha de comando). Testes: `test/geral/implantacao_*.test.js`.

## Como funciona

A base nova nasce da **matriz da base modelo**, que vem do **pacote de arquivos `implantacao/modelo/`** (versionado com a API): a implantação funciona num
servidor MySQL **vazio**, sem nenhuma base modelo instalada nele. Só precisa do `mysql` (cliente) no servidor da API. (Alternativa: `IMPLANTACAO_MODELO=banco`
clona a base `modelo_*` viva do servidor, como era antes; é o que a API faz sozinha se a pasta do pacote não existir.) Depois vem o cadastro dos dados do cliente:

| # | Etapa | O que faz |
|---|---|---|
| 1 | `conferir` | Servidor de destino acessível, permissões do usuário do banco, prefixo livre (409 se já existe), pacote da base modelo íntegro (ou, sem pacote, a base `modelo_*` completa no servidor) |
| 2 | `bancos` | Cria os 7 bancos `<prefixo>_publico`, `_principal`, `_financeiro`, `_producao`, `_xlog`, `_pedagogico`, `_sped_efd` (latin1) |
| 3 | `estrutura` | Importa `estrutura_<banco>.sql` do pacote trocando o prefixo (sem pacote: `mysqldump --no-data` da modelo viva) (duas passadas, por causa das views entre bancos); confere que nenhum objeto cita a modelo |
| 4 | `catalogos` | Importa os catálogos oficiais (`catalogos_<banco>.sql.gz` do pacote; lista em `implantacao/catalogos.txt`: estados, municípios, NCM, permissões, `versao_script_sax`...) |
| 5 | `scripts` | Por padrão **não roda**: os `scripts_banco/script_*.sql` da API já estão aplicados na base modelo (e vêm na cópia). `IMPLANTACAO_APLICAR_SCRIPTS=S` reaplica na base nova (lento: alguns varrem o `information_schema` do servidor inteiro) |
| 6 | `versoes` | Aplica as versões do cadastro central (xkeyhosts17) ainda não anotadas. Sem `XKEYHOSTS_DB_PASSWORD` na API, é ignorada com aviso |
| 7 | `seed` | Cadastra empresa, supervisor, séries, transações padrão, o token da API do SAX Web e os demais dados iniciais do pacote (`services/implantacao/seed/comercio.js`) |
| 8 | `conferencia` | Os 7 bancos existem, há 1 empresa, 1 supervisor, versões e permissões copiadas |

Qualquer falha **apaga só os bancos que a própria implantação criou** (nunca um banco que já existia) e a tarefa fica em `erro`.
Só roda uma implantação por vez (409 para a segunda). O andamento fica na memória da API por 12 horas.

## Rota

Sem JWT (a base ainda não existe). Autenticação pelo segredo de serviço `IMPLANTACAO_TOKEN` no header `x-implantacao-token`; sem a
variável a rota responde 503. 10 segredos errados em 15 minutos bloqueiam o IP por 15 minutos (429).

```
POST /implantacao        202 { id, situacao, prefixo, cnpj, etapas }
GET  /implantacao/:id    200 { situacao, atual, etapas[], avisos[], resultado{ prefixo, bancos, empresa, supervisor, token_api }, erro }
```

Corpo do POST:

```json
{
  "prefixo": "clientenovo",
  "ip": "192.168.100.241",
  "pacotes": ["comercio"],
  "empresa": {
    "cnpj": "30.507.085/0001-60", "razao_social": "Exemplo Ltda", "nome_fantasia": "Exemplo",
    "inscricao_estadual": "123456", "regime_tributario": "S", "cnae": "4744-0/99",
    "telefone": "(44) 3000-1500", "email": "contato@exemplo.com.br", "site": "",
    "endereco": { "cep": "87000-000", "logradouro": "Rua A", "numero": "10", "complemento": "", "bairro": "Centro", "cidade": "Maringá", "uf": "PR", "codigo_ibge": "4115200" }
  },
  "supervisor": { "nome": "Maria Souza", "email": "maria@exemplo.com.br", "apelido": "", "senha": "Senha2026" }
}
```

- `prefixo`: minúsculas, números e `_`, começando por letra (2 a 30). Nomes reservados (engepad, demo, modelo, teste, xkey...) são recusados.
- `regime_tributario`: `S` Simples Nacional, `N` regime normal (define a variante das transações).
- `pacotes`: só `comercio` por enquanto (vazio vale `comercio`).
- `supervisor.senha`: provisória (mínimo 8, letras e números); o supervisor troca no primeiro acesso (`TROCAR_SENHA = 'S'`). O login é o
  `apelido` ou, sem ele, a parte do e-mail antes do `@`. A senha **não é registrada em log nem devolvida**.
- Respostas: 401 segredo inválido, 403 IP fora de `IMPLANTACAO_SERVIDORES`, 409 prefixo já existe ou outra implantação em andamento,
  422 dados inválidos (lista em `erros`), 429 muitas tentativas, 503 desligada ou base modelo ausente.

## O que o seed grava (pacote Comércio)

Empresa (filial 1, `ENDERECO_CLIENTE_OBRIGATORIO = 'N'`), centros de custo, setor Estoque, **séries de nota** (PS, PE, NE, XL, TR, CE) e as
**4 transações padrão** (Compra de mercadoria, Venda de mercadoria, Devolução de compra, Devolução de venda), supervisor, unidades, categoria/grupo/
subgrupo/marca "Geral", tabela de preço Varejo, formas de pagamento, conta Caixa e tipos de recebimento, plano financeiro, situações e tipos de
pedido, cliente "Consumidor final", vínculos da empresa, parâmetros de NF-e/NFS-e em homologação e o **token da API do SAX Web**
(`parametro_api_sax`, gerado por empresa e devolvido em `resultado.token_api`: o portal o grava como `token_api` da habilitação).

- Séries e transações vêm de moldes (`services/implantacao/seed/moldes/*.json`), extraídos de uma base de referência por
  `node implantacao/extrair_moldes.js [prefixo]` (só SELECT; hoje `camacho`). Os CFOP das transações (`CFOP01..`) são códigos do catálogo
  `publico.regras_cfop`, que vai na cópia da modelo. As transações são as mesmas nos dois regimes: o que muda com o regime está nas regras de imposto.
- **Regras de ICMS, PIS e COFINS (`regras_icms`, `itens_regra_*`) NÃO são criadas**: dependem da UF e do regime e são do fiscal definir
  (`base_inicial_novos_clientes.md`, item 21). Sem elas a nota fiscal não calcula imposto; pedido, estoque e financeiro funcionam.

## Segurança

- A API conecta no IP informado com `DB_USER`/`DB_PASSWORD`: em produção preencha `IMPLANTACAO_SERVIDORES` (IPs liberados). O IP é
  validado (recusa 0.0.0.0, 127.x, 169.254.x e multicast). Com `DB_LOCAL_HOST` (desenvolvimento) vale ele e o IP é ignorado.
- Usa o `mysqldump` e o `mysql` do servidor da API (no PATH, ou `MYSQLDUMP_CAMINHO` / `MYSQL_CAMINHO`); a senha vai por `MYSQL_PWD`, nunca na linha de comando.
- O token do portal (`IMPLANTACAO_TOKEN`) é gerado por quem instala, fica só no `.env` da API e no `.env` do portal.

## Variáveis (`.env.example`)

`IMPLANTACAO_TOKEN`, `IMPLANTACAO_SERVIDORES`, `IMPLANTACAO_MODELO` (`banco` força a base modelo viva em vez do pacote), `IMPLANTACAO_PACOTE_PASTA` (outra pasta para o pacote),
`MODELO_PREFIXO` (padrão `modelo`) e `MODELO_HOST` (padrão `DB_LOCAL_HOST`/`DB_HOST`), só para a base modelo viva e para gerar o pacote,
`MYSQLDUMP_CAMINHO`, `MYSQL_CAMINHO`, `IMPLANTACAO_APLICAR_SCRIPTS`. Todas opcionais, exceto o token para ligar a rota.

## Linha de comando

```
node implantacao/exportar_modelo.js [prefixo=modelo]            gera o pacote implantacao/modelo/ a partir de uma base modelo atualizada
implantacao/criar_modelo.sh [origem=engepad] [destino=modelo]   cria/recria a base modelo a partir da engepad (só para quem mantém a matriz)
node implantacao/aplicar_scripts.js [prefixo]                   aplica os scripts_banco/ da API na modelo
node implantacao/criar_base.js dados.json                       cria uma base de cliente (o mesmo código da rota)
```

## Manter a base modelo (o pacote) em dia

O pacote `implantacao/modelo/` é gerado de uma base modelo (`node implantacao/exportar_modelo.js`, só leitura nela) e vai no repositório junto com
o código. **Regere-o e envie junto da API** depois de cada versão que mude a estrutura ou os catálogos. A base modelo usada para gerar é uma base como as dos clientes: precisa receber as mesmas atualizações. Depois de cada versão nova do desktop ou script novo
em `scripts_banco/`: rode "Atualizar banco" para o prefixo `modelo` (ou `aplicar_scripts.js modelo`). Sem isso, o cliente novo nasce
atrasado e a etapa `versoes` aplica o que faltar (com `XKEYHOSTS_DB_*` configurado). A modelo nunca tem dados de cliente
(conferido na criação: `cad_clie`, `cad_vend`, `empresas` vazios). Quem só implanta clientes não precisa ter a modelo: usa o pacote.

## Fora do escopo desta entrega

Certificado digital, contas bancárias, integrações e grupos de usuários entram depois (assistente do primeiro acesso). As transações
e regras fiscais estão descritas em `base_inicial_novos_clientes.md` (seção 4.2).
