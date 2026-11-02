// Colaboradores: casos da tela Parâmetros > Colaboradores e do login (bloqueado, primeiro acesso com a senha em
// branco, senha antiga no formato MD5 do desktop, sem empresa liberada, liberação com empresa que não existe mais),
// cadastro completo (documentos, endereço, telefone) dos colaboradores-base e dados de RH fictícios.
// Pode rodar sozinho sobre uma base demo já gerada: node demo/dados/colaboradores_cadastro.js
const u = require('./util');
const senhas = require('../../utils/senha_sax');
const { SENHA } = require('./base');

const ENDERECOS = [
  ['Rua das Palmeiras', '120', 'Zona 7', '87020-100'], ['Avenida Brasil', '3450', 'Centro', '87013-000'],
  ['Rua Pioneiro João Ferreira', '88', 'Jardim Alvorada', '87033-210'], ['Rua Santos Dumont', '901', 'Zona 3', '87050-120'],
  ['Avenida Colombo', '5790', 'Jardim Universitário', '87020-900'], ['Rua Néo Alves Martins', '2140', 'Zona 1', '87013-060'],
  ['Rua Tamandaré', '455', 'Vila Operária', '87050-300'], ['Rua Marcílio Dias', '77', 'Zona 5', '87015-310'],
  ['Avenida Cerro Azul', '1900', 'Jardim Novo Horizonte', '87010-055'], ['Rua Arthur Thomas', '640', 'Zona 4', '87014-200'],
  ['Rua Joubert de Carvalho', '320', 'Zona 1', '87013-200'],
];

// [código, nome, apelido, tipo, função, situação de acesso]
const NOVOS = [
  [6, 'Bruno Calixto Ramos', 'bruno', 'F', 'Auxiliar de estoque', 'bloqueado'],
  [7, 'Patrícia Sena Moura', 'patricia', 'V', 'Vendedora externa', 'primeiro_acesso'],
  [8, 'Otávio Lins Pacheco', 'otavio', 'F', 'Assistente administrativo', 'md5'],
  [9, 'Heloísa Queiroz Prado', 'heloisa', 'T', 'Técnica de instalação', 'sem_filial'],
  [10, 'Sérgio Matos Freire', 'sergio', 'I', 'Indicação (arquiteto parceiro)', 'sem_acesso'],
];

async function gerar(ctx = { avisos: [], contagem: {} }) {
  const cad = u.T('publico', 'cad_vend');
  // Cadastro completo dos colaboradores-base (o gerador original grava só nome, apelido e contato)
  for (const codigo of [1, 2, 3, 4, 5]) {
    const [rua, numero, bairro, cep] = ENDERECOS[codigo - 1];
    await u.sql(`UPDATE ${cad} SET RG = IF(TRIM(RG) = '', ?, RG), CPF = IF(TRIM(CPF) = '', ?, CPF), TELEFONE = IF(TRIM(TELEFONE) = '', ?, TELEFONE),
      ENDERECO = IF(TRIM(ENDERECO) = '', ?, ENDERECO), NUMERO = IF(TRIM(NUMERO) = '', ?, NUMERO), BAIRRO = IF(TRIM(BAIRRO) = '', ?, BAIRRO),
      CEP = IF(CEP IN ('', '00000-000'), ?, CEP), COD_CIDADE_IBGE = 4115200, DATA_ATIVACAO = IF(DATA_ATIVACAO > '1900-01-01', DATA_ATIVACAO, DATA_CADASTRO),
      ULT_SENHA = IF(ULT_SENHA > '1900-01-01', ULT_SENHA, ?) WHERE CODIGO = ?`,
    [`${u.inteiro(10, 99)}.${u.inteiro(100, 999)}.${u.inteiro(100, 999)}-${u.inteiro(1, 9)}`, u.cpf(), u.fixo(), rua, numero, bairro, cep, u.dia(-20), codigo]);
  }

  // Colaboradores dos casos especiais (só os que ainda não existem)
  const existentes = new Set((await u.sql(`SELECT CODIGO FROM ${cad}`)).map((l) => l.CODIGO));
  const linhas = [];
  NOVOS.forEach(([codigo, nome, apelido, tipo, funcao, caso], i) => {
    if (existentes.has(codigo)) return;
    const [rua, numero, bairro, cep] = ENDERECOS[5 + i];
    const senha = caso === 'primeiro_acesso' ? senhas.senhaInicial()
      : caso === 'md5' ? senhas.md5Desktop(SENHA, senhas.temperoAleatorio(), '$1$')
        : senhas.sha256(SENHA);
    linhas.push({
      CODIGO: codigo, TIPO: tipo, NOME: nome, APELIDO: apelido, CPF: u.cpf(), RG: `${u.inteiro(10, 99)}.${u.inteiro(100, 999)}.${u.inteiro(100, 999)}-${u.inteiro(1, 9)}`,
      EMAIL: u.emailDe(nome), CELULAR: u.celular(), TELEFONE: u.fixo(), FUNCAO: funcao, ENDERECO: rua, NUMERO: numero, BAIRRO: bairro, CEP: cep,
      CIDADE: 'Maringá', ESTADO: 'PR', COD_CIDADE_IBGE: 4115200, DATA_CADASTRO: u.dia(-200 + i * 30), DATA_ATIVACAO: u.dia(-200 + i * 30), DATA_CONTRAT: u.dia(-200 + i * 30),
      OBSERVACOES: '', SENHA: senha, ULT_SENHA: caso === 'primeiro_acesso' ? u.dia(-30) : u.dia(-10),
      ACESSO: caso === 'sem_acesso' ? 'N' : 'S', ATIVO: 'S', SUPERVISOR: 'N', BLOQUEADO: caso === 'bloqueado' ? 'S' : 'N',
      COMISSIONADO: tipo === 'V' || tipo === 'I' ? 'S' : 'N', DEPART: 1, SETOR: 1, COD_BARRAS: String(codigo).padStart(13, '0'),
    });
  });
  if (linhas.length) await u.inserir('publico', 'cad_vend', linhas);

  // Empresas liberadas: todos menos a Heloísa (sem filial); o Otávio tem também uma empresa que não existe mais (99)
  const uf = u.T('principal', 'usuario_filial');
  for (const codigo of [6, 7, 8, 10]) {
    await u.sql(`INSERT INTO ${uf} (LIG_ID_USUARIO, LIG_ID_FILIAL, PRIORIDADE) SELECT ?, 1, 1 FROM DUAL
      WHERE NOT EXISTS (SELECT 1 FROM ${uf} WHERE LIG_ID_USUARIO = ? AND LIG_ID_FILIAL = 1)`, [codigo, codigo]);
  }
  await u.sql(`INSERT INTO ${uf} (LIG_ID_USUARIO, LIG_ID_FILIAL, PRIORIDADE) SELECT 8, 99, 2 FROM DUAL
    WHERE NOT EXISTS (SELECT 1 FROM ${uf} WHERE LIG_ID_USUARIO = 8 AND LIG_ID_FILIAL = 99)`);
  // Bruno com tentativas de senha errada (para "Desbloquear senha incorreta")
  await u.sql(`UPDATE ${cad} SET TENTATIVAS_SENHA_ERRADA = 5, DATA_BLOQUEIO_SENHA_ERRADA = NOW() WHERE CODIGO = 6`);

  // Recursos humanos fictícios (permissão 1011)
  const rh = [
    [2, 'Vendedora interna', 2850.00, 450.00, 'Banco do Brasil', '1234-5', '45678-9', 'carla.duarte@exemplo.com.br'],
    [3, 'Comprador', 4200.00, 0, 'Caixa Econômica', '0456', '00012345-6', '(44) 99852-3317'],
    [4, 'Analista financeira', 5100.00, 600.00, 'Sicredi', '0812', '98765-4', 'juliana.nogueira@exemplo.com.br'],
    [5, 'Encarregado de expedição', 3300.00, 300.00, 'Itaú', '3456', '11223-4', '(44) 99915-5532'],
    [6, 'Auxiliar de estoque', 2100.00, 0, 'Bradesco', '2201', '55443-2', 'bruno.calixto@exemplo.com.br'],
  ];
  for (const [codigo, funcao, salario, extra, banco, agencia, conta, pix] of rh) {
    await u.sql(`UPDATE ${cad} SET FUNCAO = ?, REMUNERACAO1 = ?, REMUNERACAO2 = ?, ULT_SAL_VALOR = ?, ULT_SAL_DATA = ?, BANCO = ?, AGENCIA = ?, CONTA_CORRENTE = ?,
      TITULAR = NOME, CHAVE_PIX = ?, NUM_REGISTRO = ?, CTPS_NUM = ?, CTPS_SERIE = ?, ULT_FERIAS_INICIO = ?, ULT_FERIAS_FIM = ?,
      DATA_CONTRAT = IF(DATA_CONTRAT > '1900-01-01', DATA_CONTRAT, DATA_CADASTRO) WHERE CODIGO = ?`,
    [funcao, salario, extra, salario, u.dia(-120), banco, agencia, conta, pix, String(1000 + codigo), u.digitos(7), u.digitos(4), u.dia(-90), u.dia(-60), codigo]);
  }
  // Aprovação de pedidos: a Juliana aprova os pedidos da Carla e da Patrícia
  const ap = u.T('principal', 'usuario_aprovacao_pedido');
  if (await u.existeTabela('principal', 'usuario_aprovacao_pedido')) {
    for (const v of [2, 7]) await u.sql(`INSERT INTO ${ap} (USUARIO_ID, VENDEDOR_ID) SELECT 4, ? FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM ${ap} WHERE USUARIO_ID = 4 AND VENDEDOR_ID = ?)`, [v, v]);
  }
  ctx.contagem.colaboradores = (await u.sql(`SELECT COUNT(*) qtd FROM ${cad}`))[0].qtd;
}

module.exports = { gerar };

if (require.main === module) {
  gerar().then(() => u.fechar()).then(() => console.log('Colaboradores da demonstração atualizados.')).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}
