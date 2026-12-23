// Dados-base gravados direto no banco (não há endpoint na API para eles): empresa, colaboradores e
// permissões, centros de custo, setores, séries, tabelas de preço, formas e tipos de recebimento.
const { createHash } = require('crypto');
const u = require('./util');
const COLABORADORES = require('./colaboradores');

const SENHA = 'Demo@2026';
const EMPRESA = {
  FILIAL: 1, RAZAO_SOCIAL: 'Comercial Exemplo Ltda', NOME_FANTASIA: 'Exemplo Materiais de Construção', NOME_REDUZ: 'Exemplo Mat.',
  ENDERECO: 'Avenida das Indústrias', NUMERO: '1500', COMPLEMENTO: 'Galpão 2', BAIRRO: 'Parque Industrial Exemplo', CIDADE: 'Maringá', ESTADO: 'PR',
  PAIS: 1058, CEP: '87000-000', TELEFONE: '(44) 3000-1500', SITE: 'www.exemplo.com.br', EMAIL: 'contato@exemplo.com.br',
  CNPJ: '11.222.333/0001-81', INSCRICAO: '123.45678-50', CMC: '45.678-9', CONTRIB: 'S', CNAE: '4744-0/99', REGIME_TRIBUT: 3,
  DECIMAL_PROD_UNIT: 2, DECIMAL_PROD_QTDE: 2, DECIMAL_PROD_UNIT_COMPRAS: 2, DECIMAL_PROD_QTDE_COMPRAS: 2, DECIMAL_PROD_UNIT_VENDAS: 2, DECIMAL_PROD_QTDE_VENDAS: 2,
  DATA_CADASTRO: '2020-03-02',
  // O padrão da coluna é S (cliente só com endereço completo e telefone fixo); os clientes pessoa física do demo têm só celular
  ENDERECO_CLIENTE_OBRIGATORIO: 'N',
};

async function gerar(ctx) {
  // Empresa (filial 1)
  const colunasEmpresa = new Set((await u.sql(`SHOW COLUMNS FROM ${u.T('principal', 'empresas')}`)).map((c) => c.Field));
  const empresa = Object.fromEntries(Object.entries(EMPRESA).filter(([c]) => colunasEmpresa.has(c)));
  await u.inserir('principal', 'empresas', [empresa]);
  ctx.empresa = 1;

  // Centros de custo (departamentos) e setores de estoque
  await u.inserir('principal', 'centro_custo', ['Loja', 'Depósito', 'Administrativo', 'Entregas', 'Vendas externas', 'Diretoria'].map((n, i) => ({ CODIGO: i + 1, NOME: n, ATIVO: 'S', DATA_CADASTRO: '2020-03-02' })));
  ctx.centrosCusto = [1, 2, 3, 4, 5, 6];
  // PADRAO_* e EST_ATUAL gravam X/vazio, como o desktop; as demais marcações, S/N
  await u.inserir('principal', 'setores', [
    { CODIGO: 1, FILIAL: 1, NOME: 'Loja', PADRAO_VENDA: 'X', PADRAO_COMPRA: '', ATIVO: 'S', DATA_CADASTRO: '2020-03-02', SITE: 'S', GERAR_BI: 'S' },
    { CODIGO: 2, FILIAL: 1, NOME: 'Depósito', PADRAO_VENDA: '', PADRAO_COMPRA: 'X', ATIVO: 'S', DATA_CADASTRO: '2020-03-02', GERAR_BI: 'S' },
    { CODIGO: 3, FILIAL: 1, NOME: 'Mostruário', PADRAO_VENDA: '', PADRAO_COMPRA: '', ATIVO: 'S', DATA_CADASTRO: '2021-05-10' },
    // Setores das transferências, requisições, grades e necessidade de compra (prod_setor.SETOR tem chave estrangeira)
    { CODIGO: 4, FILIAL: 1, NOME: 'Produção', PADRAO_VENDA: '', PADRAO_COMPRA: '', PADRAO_PRODUCAO: 'X', ATIVO: 'S', DATA_CADASTRO: '2021-08-02', GERAR_LOTEPRODUCAO: 'S' },
    { CODIGO: 5, FILIAL: 1, NOME: 'Avarias', PADRAO_VENDA: '', PADRAO_COMPRA: '', ATIVO: 'S', DATA_CADASTRO: '2021-08-02', CONSIDERAR_NECESSIDADE_COMPRA: 'N' },
    { CODIGO: 6, FILIAL: 1, NOME: 'Depósito externo', PADRAO_VENDA: '', PADRAO_COMPRA: '', ATIVO: 'S', DATA_CADASTRO: '2022-02-01' },
    // Tela Setores de estoque: outra empresa, dropship, inativo e setores sem uso (fora do estoque atual, para a exclusão)
    { CODIGO: 7, FILIAL: 2, NOME: 'Loja Londrina', PADRAO_VENDA: '', PADRAO_COMPRA: '', ATIVO: 'S', DATA_CADASTRO: '2023-04-12', SITE: 'S' },
    { CODIGO: 8, FILIAL: 1, NOME: 'Dropship fornecedor', PADRAO_VENDA: '', PADRAO_COMPRA: '', ATIVO: 'S', DATA_CADASTRO: '2024-06-03', DROPSHIP: 'S', CONSIDERAR_NECESSIDADE_COMPRA: 'N' },
    { CODIGO: 9, FILIAL: 1, NOME: 'Antigo galpão', PADRAO_VENDA: '', PADRAO_COMPRA: '', ATIVO: 'N', DATA_CADASTRO: '2019-01-15' },
    { CODIGO: 10, FILIAL: 1, NOME: 'Quarentena', PADRAO_VENDA: '', PADRAO_COMPRA: '', ATIVO: 'S', DATA_CADASTRO: '2025-09-01' },
  ]);
  // Avarias e os setores sem uso ficam fora do estoque atual (EST_ATUAL vazio)
  await u.sql(`UPDATE ${u.T('principal', 'setores')} SET EST_ATUAL = '' WHERE CODIGO IN (5, 8, 9, 10)`);
  await u.inserir('principal', 'series', [
    { FILIAL: 1, CODIGO: 1, NOME: 'NF-e', SERIE: '1', MODELO: '55' },
    { FILIAL: 1, CODIGO: 2, NOME: 'NFC-e', SERIE: '1', MODELO: '65' },
    { FILIAL: 1, CODIGO: 3, NOME: 'Pedido sem nota', SERIE: 'P', MODELO: '00' },
  ]);

  // Colaboradores (o 1 é o supervisor dos prints) e as permissões dos demais
  await u.inserir('publico', 'cad_vend', COLABORADORES.map((c) => ({
    CODIGO: c.codigo, TIPO: 'V', NOME: c.nome, APELIDO: c.apelido, CPF: c.cpf === null ? '' : u.cpf(), EMAIL: c.email, CELULAR: c.celular,
    FUNCAO: c.funcao, CIDADE: 'Maringá', ESTADO: 'PR', DATA_CADASTRO: '2020-03-02', DATA_CONTRAT: '2020-03-02', OBSERVACOES: '',
    SENHA: createHash('sha256').update(SENHA).digest('hex'), ACESSO: 'S', ATIVO: 'S', SUPERVISOR: c.supervisor, COMISSIONADO: c.codigo === 2 ? 'S' : 'N',
    DEPART: c.codigo === 4 ? 3 : 1, SETOR: 1,
  })));
  const catalogo = new Set((await u.sql(`SELECT ITEM_IDX FROM ${u.T('principal', 'permissoes_funcoes')}`)).map((l) => l.ITEM_IDX));
  const permissoes = [];
  for (const c of COLABORADORES) {
    for (const p of c.permissoes) {
      if (catalogo.has(p)) permissoes.push({ VENDEDOR: c.codigo, OPCOES: p });
      else ctx.avisos.push(`Permissão ${p} (colaborador ${c.codigo}) não existe no catálogo — ignorada`);
    }
  }
  await u.inserir('principal', 'permissoes', permissoes);
  ctx.vendedores = [2, 1];

  // Tabelas de preço
  await u.inserir('publico', 'tab_precos', [
    { CODIGO: 1, DESCRICAO: 'Varejo', PADRAO: 'S', ATIVO: 'S', DATA_CADASTRO: '2020-03-02' },
    { CODIGO: 2, DESCRICAO: 'Atacado / construtoras', PADRAO: 'N', ATIVO: 'S', DATA_CADASTRO: '2020-03-02' },
    { CODIGO: 3, DESCRICAO: 'Promoção de fim de mês', PADRAO: 'N', ATIVO: 'N', DATA_CADASTRO: '2023-08-01' },
  ]);

  // Formas de pagamento e tipos de recebimento (usados nos títulos da conciliação e na tela de formas de pagamento)
  // [descrição, parcelas, dias até a 1ª, intervalo, % desconto, % acréscimo, site, ativa]
  await u.inserir('publico', 'cad_fpgt', [
    ['À vista', 1, 0, 0, 3, 0, 'S', 'S'], ['30 dias', 1, 30, 30, 0, 0, 'S', 'S'], ['30/60 dias', 2, 30, 30, 0, 0, 'S', 'S'],
    ['30/60/90 dias', 3, 30, 30, 0, 2.5, 'N', 'S'], ['Entrada/30 dias', 2, 0, 30, 0, 0, 'N', 'S'], ['28 dias', 1, 28, 28, 0, 0, 'N', 'N'],
  ].map(([d, p, e, i, desc, acr, site, ativo], k) => ({
    CODIGO: k + 1, DESCRICAO: d, NUM_PARCELAS: p, DIAS_ENTRADA: e, INTERVALO: i, PRAZO_MEDIO: e + (i * (p - 1)) / 2,
    DESCONTO: desc, ACRESCIMO: acr, DESC_MAXIMO: 10, SITE: site, ATIVO: ativo, DATA_CADASTRO: '2020-03-02',
  })));
  await u.inserir('financeiro', 'tip_rece', [
    ['Dinheiro', 'S', 'N', 'N'], ['Boleto bancário', 'N', 'N', 'S'], ['PIX', 'N', 'N', 'N'], ['Cartão de crédito', 'N', 'S', 'N'], ['Cartão de débito', 'N', 'S', 'N'], ['Transferência bancária', 'N', 'N', 'N'],
  ].map(([n, din, car, cob], k) => ({ FILIAL: 1, CODIGO: k + 1, NOME: n, DINHEIRO: din, CARTAO: car, COBRANCA: cob, ATIVO: 'S', INSTRUCOES_JUROS: '', CONFIGURACAO: '' })));
  // Contas, encargos e integração (fictícios) para as listagens e filtros de tipos de recebimento mostrarem casos reais
  const tipoRece = (codigo, campos) => u.sql(`UPDATE ${u.T('financeiro', 'tip_rece')} SET ${Object.keys(campos).map((c) => `${c} = ?`).join(', ')} WHERE CODIGO = ?`, [...Object.values(campos), codigo]);
  // tip_rece.CONTA tem chave estrangeira para ct_mvto (tip_rece_ibfk_2, vinda da engepad), e as contas movimento só são
  // gravadas depois (dados/financeiro.js): os códigos ficam válidos ao fim da geração
  await u.sql('SET FOREIGN_KEY_CHECKS = 0');
  await tipoRece(1, { CONTA: 1, MOVIMENTO_CONTA: 'S', DATA_CADASTRO: '2020-03-02' });
  await tipoRece(2, { CONTA: 4, JUROS: 0.033, MULTA: 2, DIAS_MULTA: 1, TARIFA_BANCARIA: 2.9, INTEGRACAO_BB_ATIVO: 'S', PROTESTAR: 'S', DATA_CADASTRO: '2020-03-02' });
  // Configuração de impressão de cobrança: texto no recibo do pagador do boleto, com os dados da nota
  await tipoRece(2, { TIPO_IMPR: 'A', TIPO_IMPRESSAO_ACBR: 'FATURAMENTO', CONFIGURACAO: ['<b>Obrigado pela preferência, »A1[000]!</b>', 'Boleto referente à nota »H9[000], emitida em »I2[000].', '', '<b>Produtos</b>', '»PROD[1]', '»D2[000]   »D6[040]                               »E5[012]', '', 'Dúvidas: »M6[000] ou »M8[000]'].join('\r\n') });
  await tipoRece(3, { CONTA: 9, MOVIMENTO_CONTA: 'S', NO_SITE: 'S', DATA_CADASTRO: '2021-06-14' });
  await tipoRece(4, { CONTA: 13, CONTA_CARTAO: 13, DIAS_PARA_COMPENSACAO: 30, NO_SITE: 'S', DATA_CADASTRO: '2020-03-02' });
  await tipoRece(5, { CONTA: 13, CONTA_CARTAO: 13, DIAS_PARA_COMPENSACAO: 1, DATA_CADASTRO: '2020-03-02' });
  await tipoRece(6, { DATA_CADASTRO: '2022-01-10' });
  await u.sql('SET FOREIGN_KEY_CHECKS = 1');
  // Tipos de recebimento aceitos em cada forma, com a taxa (cartão de crédito com a taxa da operadora)
  const taxas = { 1: [[1, 0], [3, 0], [5, 1.49]], 2: [[2, 0], [3, 0]], 3: [[2, 0], [4, 3.29]], 4: [[2, 0], [4, 3.99]], 5: [[1, 0], [2, 0], [3, 0]], 6: [[2, 0]] };
  await u.inserir('publico', 'tiporec_fpgto', Object.entries(taxas).flatMap(([forma, tipos]) =>
    tipos.map(([tipo, taxa]) => ({ FORMA_PGTO: Number(forma), TIPO_REC: tipo, TAXA: taxa }))));
}

module.exports = { gerar, SENHA, EMPRESA };
