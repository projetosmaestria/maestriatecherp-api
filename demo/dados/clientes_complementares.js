// Dados adicionais do cadastro de clientes (condições comerciais, padrões, CRM, observações, dados pessoais,
// referências, Serasa, produção e e-commerce) em alguns clientes fictícios do demo, para os testes e os prints da wiki.
// Campos de controller/geral/cliente_dados_adicionais.js. Reexecutável: só atualiza clientes existentes.
const u = require('./util');

const latin1 = (t) => Buffer.from(t, 'latin1');

async function gerar() {
  const T = u.T;
  const clientes = await u.sql(`SELECT CODIGO, FIS_JUR FROM ${T('publico', 'cad_clie')} ORDER BY CODIGO LIMIT 12`);
  if (clientes.length < 4) return;
  const pf = clientes.filter((c) => c.FIS_JUR === 'F');
  const pj = clientes.filter((c) => c.FIS_JUR === 'J');
  const um = async (sql) => ((await u.sql(sql))[0] || {});
  const transacao = (await um(`SELECT ID id FROM ${T('principal', 'transacoes')} WHERE ENT_SAI = 'S' ORDER BY ID LIMIT 1`)).id || null;
  const empresa = (await um(`SELECT FILIAL f FROM ${T('principal', 'empresas')} ORDER BY FILIAL LIMIT 1`)).f || null;
  const fornecedor = (await um(`SELECT CODIGO c FROM ${T('publico', 'cad_forn')} ORDER BY CODIGO LIMIT 1`)).c || null;
  const plano = (await um(`SELECT CODIGO c FROM ${T('principal', 'plano_financeiro')} WHERE ATIVO = 'S' ORDER BY CODIGO DESC LIMIT 1`)).c || 0;
  const midia = (await um(`SELECT id FROM ${T('principal', 'crm_midias')} ORDER BY id LIMIT 1`)).id || 0;
  const campanha = (await u.existeTabela('principal', 'crm_campanhas')) ? (await um(`SELECT id FROM ${T('principal', 'crm_campanhas')} ORDER BY id LIMIT 1`)).id || 0 : 0;

  const atualizar = (codigo, campos) => {
    const nomes = Object.keys(campos);
    return u.sql(`UPDATE ${T('publico', 'cad_clie')} SET ${nomes.map((n) => `\`${n}\` = ?`).join(', ')} WHERE CODIGO = ?`, [...nomes.map((n) => campos[n]), codigo]);
  };

  // Pessoa jurídica: condições comerciais, padrões, CRM, referências comerciais e bancárias, Serasa e e-commerce
  const [a, b] = pj;
  await atualizar(a.CODIGO, {
    PERC_DESC: 5, PERC_ACRESC: 2.5, PERC_DESC_ADICIONAL_FINANCEIRO: 1.5, POTENCIAL_COMPRA: '80', VAL_FATOR: 1.15,
    EXIGIR_CONTATO: 'S', COBRAR_ACRESC: 'S', EXIGIR_CLIENTE_FINANCEIRO: 'N',
    TRANSACAO_PADRAO_ID: transacao, EMPRESA_PADRAO_ID: empresa, FORNECEDOR_PADRAO_ID: fornecedor, LIG_ID_PLANO_FINANCEIRO: plano,
    TOLLFREE: '0800 555 0101', EMAIL_APROVAR_NF_NFS: 'aprovacao.notas@exemplo-demo.com.br', MIDIA_CRM_ID: midia, CAMPANHA_CRM_ID: campanha,
    DATA_RECAD: u.dia(-15), TIPO_ASSINANTE: 'CO', DESCRICAO_ADICIONAL: 'Obra principal no bairro Jardim Europa',
    OBSERVACOES: latin1('Cliente prefere entregas pela manhã.\nConferir o pedido de compra antes de faturar.'),
    REF4: 'Distribuidora Horizonte Ltda', CONTATO4: 'Marina Souza', TEL4: '(44) 3333-1020', EMAIL4: 'financeiro@horizonte-demo.com.br',
    CLIENTE_DESDE4: u.dia(-1460), FORMA_PGTO4: 2, PONTUAL4: 0, DATA_MAIOR_COMPRA4: u.dia(-200), VAL_MAIOR_COMPRA4: 18500, DATA_ULT_COMPRA4: u.dia(-30), VAL_ULT_COMPRA4: 4200,
    OBS_COMERCIAL1: latin1('Paga sempre em dia; limite de 30 dias.'),
    REF5: 'Madeireira Pinheiral', CONTATO5: 'Otávio Lins', TEL5: '(44) 3222-4545', FORMA_PGTO5: 1, PONTUAL5: 1, CLIENTE_DESDE5: u.dia(-900),
    BANCO7: 'Banco Exemplo', AGENCIA7: '1234-5', CONTA7: '98765-0', REF7: 'Renata (gerente PJ)', TEL7: '(44) 3025-7788',
    OBS_BANCARIA: latin1('Conta movimentada há mais de 5 anos.'),
    SERASA_ATUALIZADO: u.dia(-10), MONITORADO_ATE: u.dia(170), PERC_PONTUAL: 96.5, QTDE_PONTUAL: 48,
    PROTESTOS_OUTROS: 1250.4, QTDE_PROTESTOS_OUTROS: 1, MAIOR_ACUMULO: 32000, DT_MAIOR_ACUMULO: u.dia(-240),
    HISTORICO: 'Consulta Serasa sem pendências relevantes; um protesto antigo em outra praça, já quitado.',
    EXIBIR_PRECO_API_ECOMMERCE: 'S', COD_SITE: 1045,
  });
  if (b) {
    await atualizar(b.CODIGO, {
      PERC_DESC: 3, POTENCIAL_COMPRA: '40', TIPO_ASSINANTE: 'IN', MIDIA_CRM_ID: midia, DATA_RECAD: u.dia(-90),
      REPRESENTANTE_ID: a.CODIGO, UTILIZA_GESTAO_FOTOS: 'S', UTILIZA_DISTRIBUICAO_AUTOMATICA: 'S', TIPO_UPLOAD: 'FTP', RENOMEIA_ARQUIVOS: 'S', CORRECAO_AUTOMATICA: 'N',
      CHEQ_DEVOL_EMPRESA: 830, QTDE_CHEQ_DEVOL_EMPRESA: 2, TITULOS_OUTROS: 2100, QTDE_TITULOS_OUTROS: 3, EMPREST: 15000, QTDE_EMPREST: 1, BANCO_EMPREST: 'Banco Exemplo',
      SERASA_ATUALIZADO: u.dia(-45),
    });
  }

  // Pessoa física: dados pessoais (trabalho, pais, cônjuge) e referências pessoais
  const pessoais = [
    { SEXO: 'F', ESTADO_CIVIL: 'C', RESIDENCIA: 'P', LOCAL_TRABALHO: 'Escola Municipal Aurora', CARGO: 'Coordenadora', SALARIO: 6800, TEMPO_SERVICO: '8 anos', RAMAL: '214',
      CEP_T: '87020-000', ENDERECO_T: 'Av. das Palmeiras', NUMERO_T: '1500', BAIRRO_T: 'Centro', CIDADE_T: 'Maringá', ESTADO_T: 'PR', PAIS_T: '1058', TELEFONE_T: '(44) 3011-2200',
      PAI: 'Antônio Zanella', MAE: 'Lúcia Barcellos', TELEFONE_PAI_MAE: '(44) 3266-1188', CEP_PAI_MAE: '87050-100', ENDERECO_PAI_MAE: 'Rua dos Ipês', NUMERO_PAI_MAE: '88', CIDADE_PAI_MAE: 'Maringá', ESTADO_PAI_MAE: 'PR',
      CONJUGE: 'Rafael Zanella', CPF_CONJUGE: u.cpf(), RG_CONJUGE: '12.345.678-9', DATA_NASC_CONJUGE: '1984-03-12', REGIME_BENS_CONJUGE: 'P', LOCAL_TRABALHO_CONJUGE: 'Oficina Rápida Sul',
      CARGO_CONJUGE: 'Mecânico', SALARIO_CONJUGE: 4200, DATA_CONTRATACAO_CONJUGE: '2015-02-01', TELEFONE_COM_CONJUGE: '(44) 3029-4040',
      OBS_PESSOAL: latin1('Prefere contato por WhatsApp depois das 18h.'),
      REF1: 'Joana Martins (vizinha)', TEL1: '(44) 99911-2233', REF2: 'Paulo Henrique (colega)', TEL2: '(44) 99822-3344',
      PERC_DESC: 2, POTENCIAL_COMPRA: '60', DATA_RECAD: u.dia(-5), TIPO_ASSINANTE: 'RE' },
    { SEXO: 'F', ESTADO_CIVIL: 'S', RESIDENCIA: 'A', LOCAL_TRABALHO: 'Clínica Bem Viver', CARGO: 'Fisioterapeuta', SALARIO: 5200, TEMPO_SERVICO: '3 anos',
      PAI: 'Rogério Figueiredo', MAE: 'Sônia Cardoso', DATA_FALECIMENTO: null, POTENCIAL_COMPRA: '20', TIPO_ASSINANTE: 'RE' },
    { SEXO: 'M', ESTADO_CIVIL: 'V', RESIDENCIA: 'O', DESCRICAO_ADICIONAL: 'Cliente antigo da loja do centro', DATA_FALECIMENTO: u.dia(-60),
      OBSERVACOES: latin1('Cadastro mantido para histórico: cliente falecido; contato pelo filho.'), TIPO_ASSINANTE: 'RE' },
  ];
  for (const [i, c] of pf.slice(0, pessoais.length).entries()) {
    const campos = { ...pessoais[i] };
    if (campos.DATA_FALECIMENTO === null) delete campos.DATA_FALECIMENTO;
    await atualizar(c.CODIGO, campos);
  }
}

module.exports = { gerar };
