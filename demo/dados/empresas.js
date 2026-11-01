// Empresas (filiais) fictícias para a tela Parâmetros > Empresas: a criação de empresa está bloqueada no SAX Web,
// então elas vão direto por SQL. Filial 2 (certificado vencendo, Simples Nacional), 3 (inativa) e 4 (sem uso, para
// testar a exclusão). Reexecutável: apaga e recria as filiais 2 a 4 e só os vínculos que esta etapa grava.
const u = require('./util');

const EMPRESAS = [
  {
    FILIAL: 2, RAZAO_SOCIAL: 'Exemplo Materiais Filial Londrina Ltda', NOME_FANTASIA: 'Exemplo Londrina', NOME_REDUZ: 'Ex. Londrina',
    ENDERECO: 'Rua das Palmeiras', NUMERO: '820', COMPLEMENTO: 'Sala 3', BAIRRO: 'Jardim Exemplo', CIDADE: 'Londrina', ESTADO: 'PR', PAIS: 1058,
    CEP: '86000-100', TELEFONE: '(43) 3300-8200', SITE: 'www.exemplo.com.br', EMAIL: 'londrina@exemplo.com.br', CNPJ: '11.222.333/0002-62',
    INSCRICAO: '901.23456-63', CMC: '12.345-6', CONTRIB: 'S', CNAE: '4744-0/99', REGIME_TRIBUT: 'S', ATIV_EMPR: 'R', SITUACAO: 'A', ATIVO: 'S',
    AVISA_VENCIMENTO_CERTIFICADO: 'S', DIAS_CERTIFICADO: 30, NOME_CON: 'Escritório Contábil Exemplo', CRC_CON: 'PR-012345/O-1',
    EMA_CON: 'contato@contabilexemplo.com.br', TEL_CON: '(43) 3300-1000', DATA_CADASTRO: '2023-08-14',
    MSG1: 'Obrigado pela preferência!', DECIMAL_PROD_UNIT: 2, DECIMAL_PROD_QTDE: 2, DECIMAL_PROD_UNIT_COMPRAS: 2, DECIMAL_PROD_QTDE_COMPRAS: 2,
    DECIMAL_PROD_UNIT_VENDAS: 2, DECIMAL_PROD_QTDE_VENDAS: 2,
  },
  {
    FILIAL: 3, RAZAO_SOCIAL: 'Exemplo Distribuidora Ltda', NOME_FANTASIA: 'Exemplo Distribuidora', NOME_REDUZ: 'Ex. Distrib.',
    ENDERECO: 'Rodovia Exemplo', NUMERO: 'km 12', COMPLEMENTO: '', BAIRRO: 'Distrito Industrial', CIDADE: 'Cascavel', ESTADO: 'PR', PAIS: 1058,
    CEP: '85800-000', TELEFONE: '(45) 3200-1200', SITE: '', EMAIL: 'distribuidora@exemplo.com.br', CNPJ: '11.222.333/0003-43',
    INSCRICAO: 'ISENTO', CMC: '98.765-4', CONTRIB: 'N', CNAE: '4679-6/99', REGIME_TRIBUT: 'N', ATIV_EMPR: 'D', SITUACAO: 'I', ATIVO: 'N',
    AVISA_VENCIMENTO_CERTIFICADO: 'N', DIAS_CERTIFICADO: 0, DATA_CADASTRO: '2021-02-01',
    DECIMAL_PROD_UNIT: 2, DECIMAL_PROD_QTDE: 2, DECIMAL_PROD_UNIT_COMPRAS: 2, DECIMAL_PROD_QTDE_COMPRAS: 2, DECIMAL_PROD_UNIT_VENDAS: 2, DECIMAL_PROD_QTDE_VENDAS: 2,
  },
  {
    FILIAL: 4, RAZAO_SOCIAL: 'Exemplo Serviços Técnicos Ltda', NOME_FANTASIA: 'Exemplo Serviços', NOME_REDUZ: 'Ex. Serviços',
    ENDERECO: 'Avenida Central', NUMERO: '45', COMPLEMENTO: '', BAIRRO: 'Centro', CIDADE: 'Curitiba', ESTADO: 'PR', PAIS: 1058,
    CEP: '80000-000', TELEFONE: '(41) 3100-4500', SITE: '', EMAIL: 'servicos@exemplo.com.br', CNPJ: '11.222.333/0004-24',
    INSCRICAO: 'ISENTO', CMC: '55.443-2', CONTRIB: 'N', CNAE: '9511-8/00', REGIME_TRIBUT: 'S', ATIV_EMPR: 'P', SITUACAO: 'A', ATIVO: 'S',
    AVISA_VENCIMENTO_CERTIFICADO: 'N', DIAS_CERTIFICADO: 0, DATA_CADASTRO: '2026-10-01',
    DECIMAL_PROD_UNIT: 2, DECIMAL_PROD_QTDE: 2, DECIMAL_PROD_UNIT_COMPRAS: 2, DECIMAL_PROD_QTDE_COMPRAS: 2, DECIMAL_PROD_UNIT_VENDAS: 2, DECIMAL_PROD_QTDE_VENDAS: 2,
  },
];

async function gerar() {
  const T = u.T;
  const colunas = new Set((await u.sql(`SHOW COLUMNS FROM ${T('principal', 'empresas')}`)).map((c) => c.Field));
  // Filial 1: inscrição estadual válida (PR), inscrição municipal e certificado vencendo daqui a 6 meses
  await u.sql(`UPDATE ${T('principal', 'empresas')} SET INSCRICAO = '123.45678-50', CMC = '45.678-9', CONTRIB = 'S', NOME_REDUZ = 'Exemplo Mat.',
    DATA_VENCIMENTO_CERTIFICADO = ?, AVISA_VENCIMENTO_CERTIFICADO = 'S', DIAS_CERTIFICADO = 30,
    NOME_CON = 'Escritório Contábil Exemplo', CRC_CON = 'PR-012345/O-1', EMA_CON = 'contato@contabilexemplo.com.br', TEL_CON = '(44) 3000-9000',
    MSG1 = 'Obrigado pela preferência!', GARANTIA = 'Garantia de 90 dias contra defeitos de fabricação.' WHERE FILIAL = 1`, [u.dia(180)]);

  await u.sql(`DELETE FROM ${T('principal', 'usuario_filial')} WHERE LIG_ID_FILIAL IN (2, 3, 4)`);
  await u.sql(`DELETE FROM ${T('principal', 'series')} WHERE FILIAL IN (2, 3, 4)`);
  await u.sql(`DELETE FROM ${T('principal', 'parametro_web_campos')} WHERE id_empresa IN (2, 3, 4)`);
  if (await u.existeTabela('principal', 'integracao_helena')) await u.sql(`DELETE FROM ${T('principal', 'integracao_helena')} WHERE EMPRESA_ID IN (2, 3, 4)`);
  await u.sql(`DELETE FROM ${T('principal', 'empresas')} WHERE FILIAL IN (2, 3, 4)`);
  const linhas = EMPRESAS.map((e, i) => {
    const l = Object.fromEntries(Object.entries(e).filter(([c]) => colunas.has(c)));
    // Filial 2: certificado vencendo em 12 dias (aviso na prévia)
    if (i === 0) l.DATA_VENCIMENTO_CERTIFICADO = u.dia(12);
    if (i === 1) l.DATA_VENCIMENTO_CERTIFICADO = u.dia(-200);
    return l;
  });
  await u.inserir('principal', 'empresas', linhas);

  // Liberação de filial: o supervisor e a Carla (2) veem a filial 2; ninguém além do supervisor vê a 3 e a 4
  await u.inserir('principal', 'usuario_filial', [
    { LIG_ID_USUARIO: 1, LIG_ID_FILIAL: 2, PRIORIDADE: 2 }, { LIG_ID_USUARIO: 2, LIG_ID_FILIAL: 2, PRIORIDADE: 2 },
    { LIG_ID_USUARIO: 1, LIG_ID_FILIAL: 3, PRIORIDADE: 3 },
  ]);
  await u.inserir('principal', 'series', [
    { FILIAL: 2, CODIGO: 21, NOME: 'NF-e', SERIE: '2', MODELO: '55' },
    { FILIAL: 3, CODIGO: 31, NOME: 'NF-e', SERIE: '3', MODELO: '55' },
  ]);
}

module.exports = { gerar };
