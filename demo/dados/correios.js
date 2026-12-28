// Etiqueta dos Correios: acesso e remetente fictícios da empresa 1 (demo/correios_simulado.js, porta 3101 — nada sai da
// máquina), embalagens cadastradas e notas de saída da transportadora 19, já ligada ao serviço 03298:
//   - 99267 e 99263 prontas para gerar; 99266 sem peso nem embalagem (lista do que falta);
//   - 99260 de cliente com contrato próprio dos Correios (cotação do frete e título a receber).
// As etiquetas não são geradas aqui: são criadas nas telas. Sozinho: node demo/dados/correios.js [--limpar]
const u = require('./util');

const PRONTAS = [[99267, 1.2], [99263, 2.5], [99260, 3.4]];
const NOTAS = [...PRONTAS.map(([c]) => c), 99266];
const EMBALAGENS = [['002', 16, 24, 32, 0, 'S'], ['002', 30, 40, 50, 0, 'N'], ['001', 0, 0, 0, 0, 'N'], ['003', 0, 0, 60, 12, 'N']];
const ACESSO = { usuario: 'correios-demo', senha: 'senha-ficticia', cartao: '0000000001', contrato: '9912000001' };

async function limpar() {
  const T = u.T;
  await u.sql(`DELETE FROM ${T('financeiro', 'ct_receb')} WHERE CODIGO IN (SELECT CONTA_RECEBER_ID FROM ${T('principal', 'codigo_rastreamento')} WHERE COD_NF IN (?) AND CONTA_RECEBER_ID > 0)`, [NOTAS]);
  await u.sql(`DELETE FROM ${T('principal', 'codigo_rastreamento')} WHERE COD_NF IN (?) AND IFNULL(PLP_CORREIOS_ID, '') <> ''`, [NOTAS]);
  await u.sql(`DELETE FROM ${T('principal', 'pendencias_integracao')} WHERE API = 'CORREIOS' AND ID_OBJETO IN (?)`, [NOTAS]);
  await u.sql(`DELETE FROM ${T('principal', 'embalagens_correios_empresa')} WHERE EMPRESA_ID = 1`);
  await u.sql(`DELETE FROM ${T('principal', 'integracao_cliente_correio_api')} WHERE ID_CORREIO_API = ?`, [ACESSO.usuario]);
}

async function gerar(ctx) {
  const T = u.T;
  await u.sql(`UPDATE ${T('principal', 'empresas')} SET ID_CORREIO_API = ?, SENHA_CORREIO_API = ?, CORREIO_NUMERO_CARTAO_POSTAGEM = ?, TOKEN_CORREIO_API = '', VALIDADE_TOKEN_CORREIO_API = NULL, CORREIO_NUMERO_CONTRATO = ?,
    CORREIO_NOME_REMETENTE = 'Loja Demonstração Ltda', CORREIO_LOGRADOURO_REMETENTE = 'Avenida Brasil', CORREIO_NUMERO_REMETENTE = '1500', CORREIO_COMPLEMENTO_REMETENTE = 'Sala 2',
    CORREIO_BAIRRO_REMETENTE = 'Centro', CORREIO_CIDADE_REMETENTE = 'Maringá', CORREIO_ESTADO_REMETENTE = 'PR', CORREIO_CEP_ORIGEM = '87013000' WHERE FILIAL = 1`, [ACESSO.usuario, ACESSO.senha, ACESSO.cartao, ACESSO.contrato]);
  for (const e of EMBALAGENS) {
    await u.sql(`INSERT IGNORE INTO ${T('principal', 'embalagens_correios_empresa')} (EMPRESA_ID, TIPO_EMBALAGEM, ALTURA, LARGURA, COMPRIMENTO, DIAMETRO, PADRAO) VALUES (1, ?, ?, ?, ?, ?, ?)`, e);
  }
  for (const [nota, peso] of PRONTAS) {
    await u.sql(`UPDATE ${T('principal', 'cad_nf')} SET TRANSPORTADORA = 19, PESO_BRUTO = ?, TIPO_EMBALAGEM_CORREIOS = '002', ALTURA_EMBALAGEM_CORREIOS = 16, LARGURA_EMBALAGEM_CORREIOS = 24,
      COMPRIMENTO_EMBALAGEM_CORREIOS = 32, DIAMETRO_EMBALAGEM_CORREIOS = 0 WHERE CODIGO = ?`, [peso, nota]);
  }
  const [nf] = await u.sql(`SELECT CODIGO_CLI_FOR c FROM ${T('principal', 'cad_nf')} WHERE CODIGO = 99260`);
  if (nf) {
    const [ja] = await u.sql(`SELECT ID FROM ${T('principal', 'integracao_cliente_correio_api')} WHERE CLIENTE_ID = ?`, [nf.c]);
    if (!ja) {
      await u.sql(`INSERT INTO ${T('principal', 'integracao_cliente_correio_api')} (CLIENTE_ID, ID_CORREIO_API, SENHA_CORREIO_API, CARTAO_POSTAGEM, TOKEN_CORREIO_API, ATIVO, NOME_REMETENTE, LOGRADOURO_REMETENTE,
        NUMERO_REMETENTE, BAIRRO_REMETENTE, CEP_REMETENTE, CIDADE_REMETENTE, ESTADO_REMETENTE, GERAR_CONTA_RECEBER, PERCENTUAL_SPREAD, TIPO_RECEBIMENTO_ID, PLANO_FINANCEIRO_ID, CENTRO_CUSTO_ID,
        DIAS_VENCIMENTO_CONTA_RECEBER, EMPRESA_NOTA_FISCAL_CONTA_RECEBER) VALUES (?, ?, ?, ?, '', 'S', 'Beatriz Demonstração Lins', 'Rua dos Andradas', '7105', 'Centro Histórico', '90010150', 'Porto Alegre', 'RS',
        'S', 10, 2, 1, 1, 7, 'S')`, [nf.c, ACESSO.usuario, ACESSO.senha, ACESSO.cartao]);
    }
    await u.sql(`UPDATE ${T('principal', 'cad_nf')} SET NOME_DESTINATARIO = 'Otávio Exemplo Prado', CPFCNPJ_DESTINATARIO = '529.982.247-25', EMAIL_DESTINATARIO = 'otavio@exemplo.com.br' WHERE CODIGO = 99260`);
  }
  if (ctx && ctx.contagem) ctx.contagem['Etiqueta dos Correios (notas preparadas)'] = NOTAS.length;
  else console.log('Correios: empresa 1 ligada ao simulador e notas preparadas');
  return 1;
}

module.exports = { gerar, limpar };

if (require.main === module) {
  (async () => {
    try {
      if (process.argv.includes('--limpar')) { await limpar(); console.log('Correios: dados do demo apagados'); }
      await gerar(null);
    } catch (e) { console.error(e); process.exitCode = 1; } finally { await u.fechar(); }
  })();
}
