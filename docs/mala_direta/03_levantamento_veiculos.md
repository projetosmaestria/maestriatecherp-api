# Mala direta de veículos — levantamento do desktop e decisões do SAX Web

Tela do desktop: `TForm_EtiqVeiculos` (Utilitários > Etiquetas > Veículos), permissão **318.01** (Acessar), na aba Venda e
Faturamento.

No SAX Web:

- API: `GET /mala_direta/veiculos` (linhas) e `/opcoes` (services/mala_direta/veiculos/);
- etiquetas: `POST /etiquetas/gerar` com a origem **VEICULO** (uma etiqueta por veículo × cópias, até 2.000 veículos) e o
  modelo pronto `VEICULO_PIMACO_6180`;
- tela: Parâmetros > Mala direta de veículos (`param/mailing_vehicles`), no saxweb3.0.

As partes comuns às malas diretas ficam em services/mala_direta/comum.js (filtros, limites), services/mala_direta/banco.js (consulta) e
controllers/mala_direta/base.js (permissão e erros). No saxweb3.0: app/Controllers/Param/Mailing_base.php (página e exportação) e
public/dist/js/helpers/mala_direta/ (filtros, grid e página).

## 1. O que o desktop faz

| Parte | Desktop |
|---|---|
| Filtros | vendedor do cliente, cliente, atividade, combustível, pessoa (física/jurídica), cliente ativo, cidade e estado |
| Ordem | estado, cidade, nome do cliente e placa |
| Lista | veículo (código, placa, modelo, marca, ano, combustível) e os dados do cliente dono dele |
| Impressão | uma etiqueta por linha marcada, no layout HTML (RelEtiqVeiculos) com as variáveis abaixo |

Variáveis do desktop e a chave no SAX Web (services/etiquetas/variaveis.js, origem VEICULO):

| Desktop | SAX Web | O que é |
|---|---|---|
| A0 | `veiculo.codigo` | Código |
| A1 | `veiculo.placa` | Placa |
| A2 | `veiculo.modelo` | Modelo |
| A3 | `veiculo.marca` | Marca |
| A4 | `veiculo.ano` | Ano |
| A5 | `veiculo.combustivel` | Combustível |
| — | `veiculo.frota` | Frota |
| A6 | `cliente.codigo` | Código |
| A7 | `cliente.nome` | Nome / razão social |
| A8 | `cliente.apelido` | Apelido / fantasia |
| A9 | `cliente.documento` | CPF / CNPJ |
| B0 | `cliente.ie_rg` | IE / RG |
| B1 | `cliente.endereco` | Endereço (rua) |
| — | `cliente.numero` | Número |
| — | `cliente.complemento` | Complemento |
| — | `cliente.endereco_completo` | Endereço completo (rua, número - complemento) |
| B2 | `cliente.bairro` | Bairro |
| B3 | `cliente.cep` | CEP |
| — | `cliente.cidade` | Cidade |
| — | `cliente.uf` | UF |
| B4 | `cliente.cidade_uf` | Cidade - UF |
| — | `cliente.pais` | País |
| B5 | `cliente.telefone` | Telefone |
| — | `cliente.telefone_residencial` | Telefone residencial |
| — | `cliente.celular` | Celular |

## 2. Diferenças intencionais

1. **Atividade** por EXISTS: o JOIN do desktop repetia o veículo a cada atividade do cliente.
2. **Combustível** pelas grafias que os dois sistemas gravam (com e sem acento) e com o elétrico do SAX Web.
3. **Busca** por placa, modelo, marca, frota ou cliente, a **faixa de códigos** de cliente e a **escolha da ordem**, que o desktop não tinha.
4. **Cópias** por veículo.
5. Consultas parametrizadas (o desktop concatenava cidade e estado no SQL).

## 3. Decisões

- Veículo e cliente não pertencem a uma empresa: não há filtro de filial liberada.
- Enumerados: pessoa TODAS, FISICA, JURIDICA; ativo TODOS, S, N; combustível TODOS, ALCOOL, BI_COMBUSTIVEL, DIESEL, GASOLINA, GNV,
  ELETRICO, OUTRO; ordem CIDADE, NOME, PLACA, CODIGO.
- Os dados são lidos de novo na geração: a tela só manda o código do veículo e as cópias.
