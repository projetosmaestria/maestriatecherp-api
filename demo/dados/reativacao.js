// CRM e BI > Reativação de clientes e filtros de compra de clientes (docs/clientes/reativacao.md): clientes
// fictícios com a última compra em cada faixa de dias (0–30, 31–90, 91–180, 181–365, mais de 365), um que nunca
// comprou, um só com nota cancelada, um só com nota de entrada (devolução), um só com nota de data futura, um que
// comprou só na empresa 2 (Rafael, liberado só na empresa 1, vê "sem compra"), um reativado (voltou a comprar depois
// de 260 dias parado), um bloqueado e um "cliente contato" (prospect, fora da carteira). Um deles com a "Última
// compra (cadastro)" diferente da das notas (como o desktop grava ao faturar outro cliente da rede/grupo).
// Permissões: Rafael (3) vê a própria carteira com valores (394.01, 394.04, 477.01); Juliana (4) vê todos os
// vendedores sem valores nem a data dos clientes dos outros (394.01, 001.18, 477.01, sem 477.02 e 394.04).
// Reexecutável: refaz as notas marcadas e reaproveita os clientes pelo nome. Rode sozinho com:
//   node -e "const u=require('./demo/dados/util');u.prepararApi().then(()=>require('./demo/dados/reativacao').gerar({})).then(()=>u.fechar())"
const u = require('./util');

const MARCA = 'demo:reativacao';

// Documentos fictícios próprios (base fixa 77.40x.xxx), para não repetir os sorteados por outras etapas
const dvCpf = (base) => { let s = 0; for (let i = 0; i < base.length; i++) s += Number(base[i]) * (base.length + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
const dvCnpj = (base) => { const pesos = base.length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]; let s = 0; for (let i = 0; i < base.length; i++) s += Number(base[i]) * pesos[i]; const r = s % 11; return r < 2 ? 0 : 11 - r; };
function documento(pessoa, i) {
  if (pessoa === 'F') {
    const n = `774${String(100000 + i * 37).slice(-6)}`;
    const c = n + dvCpf(n) + dvCpf(n + dvCpf(n));
    return `${c.slice(0, 3)}.${c.slice(3, 6)}.${c.slice(6, 9)}-${c.slice(9)}`;
  }
  const n = `7740${String(1000 + i * 53).slice(-4)}0001`;
  const d1 = dvCnpj(n);
  const c = n + d1 + dvCnpj(n + d1);
  return `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5, 8)}/${c.slice(8, 12)}-${c.slice(12)}`;
}
const CIDADES = {
  maringa: [4115200, 'Maringá', 'PR', '87013-'], londrina: [4113700, 'Londrina', 'PR', '86010-'], curitiba: [4106902, 'Curitiba', 'PR', '80010-'],
  cascavel: [4104808, 'Cascavel', 'PR', '85801-'], joinville: [4209102, 'Joinville', 'SC', '89201-'], campinas: [3509502, 'Campinas', 'SP', '13010-'],
};

// [nome, fantasia, pessoa, cidade, vendedor, rede (índice em redes_grupos ou 0), atividade, caso, valor mensal]
// casos: dias = última compra há N dias (com 14 meses de compras antes); nunca; cancelada; entrada; futura; empresa2; reativado
const CLIENTES = [
  ['Construtora Alicerce Forte Ltda', 'Alicerce Forte', 'J', 'maringa', 3, 1, 'R', { dias: 8 }, 4200],
  ['Marcenaria Bom Corte Ltda', 'Bom Corte', 'J', 'maringa', 7, 0, 'P', { dias: 45 }, 1800],
  ['Elétrica Faísca Comércio Ltda', 'Faísca Elétrica', 'J', 'londrina', 3, 6, 'R', { dias: 120 }, 6500],
  ['Telhados Céu Azul ME', 'Céu Azul Telhados', 'J', 'cascavel', 7, 0, 'P', { dias: 150 }, 2300],
  ['Incorporadora Horizonte Sul S.A.', 'Horizonte Sul', 'J', 'curitiba', 3, 5, 'I', { dias: 200 }, 9800],
  ['Rogério Pacheco Lemos', 'Rogério', 'F', 'maringa', 7, 0, 'U', { dias: 300 }, 650],
  ['Revestimentos Pedra Nobre Ltda', 'Pedra Nobre', 'J', 'joinville', 4, 4, 'D', { dias: 420 }, 3100],
  ['Hidráulica Gota Certa Ltda', 'Gota Certa', 'J', 'campinas', 3, 0, 'R', { dias: 700 }, 7200],
  ['Simone Arantes Viana', 'Simone', 'F', 'maringa', 7, 0, 'U', { nunca: true }, 0],
  ['Pinturas Arco-Íris ME', 'Arco-Íris Pinturas', 'J', 'londrina', 3, 7, 'P', { cancelada: 60 }, 900],
  ['Vidraçaria Cristal Claro Ltda', 'Cristal Claro', 'J', 'maringa', 7, 0, 'R', { entrada: 40 }, 1200],
  ['Paisagismo Jardim Vivo Ltda', 'Jardim Vivo', 'J', 'curitiba', 3, 14, 'P', { futura: 20 }, 1500],
  ['Depósito Londrinense de Materiais Ltda', 'Depósito Londrinense', 'J', 'londrina', 3, 0, 'D', { empresa2: 100 }, 5400],
  ['Climatização Brisa Fresca Ltda', 'Brisa Fresca', 'J', 'cascavel', 7, 10, 'R', { reativado: [260, 12] }, 3800],
  ['Serralheria Ferro Forte Ltda', 'Ferro Forte', 'J', 'maringa', 4, 0, 'I', { dias: 250, bloqueado: true }, 2700],
  ['Lucas Fernandes Brito', 'Lucas', 'F', 'campinas', 7, 0, 'U', { nunca: true, prospect: true }, 0],
];

async function gerar(ctx = {}) {
  const T = u.T;
  // Venda na empresa 2 (a demo só tinha a transferência recebida da matriz)
  const [venda2] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'transacoes')} WHERE FILIAL = 2 AND CODIGO = 20`);
  if (!venda2) {
    const [modelo] = await u.sql(`SELECT * FROM ${T('principal', 'transacoes')} WHERE FILIAL = 1 AND CODIGO = 1`);
    const linha = { ...modelo, FILIAL: 2, CODIGO: 20, NOME: 'Venda de mercadoria (Londrina)', GERAR_BI: 'N' };
    delete linha.ID;
    await u.inserir('principal', 'transacoes', [linha]);
  }
  const redes = (await u.sql(`SELECT CODIGO FROM ${T('publico', 'redes_grupos')} ORDER BY CODIGO`)).map((l) => l.CODIGO);
  const [midias, campanhas] = await Promise.all([
    u.sql(`SELECT id FROM ${T('principal', 'crm_midias')} ORDER BY id`).catch(() => []),
    u.sql(`SELECT id FROM ${T('principal', 'crm_campanhas')} ORDER BY id`).catch(() => []),
  ]);

  // Refaz as notas desta etapa
  const antigas = (await u.sql(`SELECT CODIGO FROM ${T('principal', 'cad_nf')} WHERE OBSERVACOES = ?`, [MARCA])).map((l) => l.CODIGO);
  if (antigas.length) {
    await u.sql(`DELETE FROM ${T('principal', 'vend_nf')} WHERE COD_NF IN (?)`, [antigas]);
    await u.sql(`DELETE FROM ${T('principal', 'cad_nf')} WHERE CODIGO IN (?)`, [antigas]);
  }

  let numero = 70001;
  const nota = async ({ cliente, data, total, filial = 1, transacao = 1, cancelada = 'N', vendedor }) => {
    const r = await u.sql(`INSERT INTO ${T('principal', 'cad_nf')} SET FILIAL = ?, SERIE = 1, NUMERO_NF = ?, TRANSACAO = ?, CLI_FOR = 'C',
        CODIGO_CLI_FOR = ?, DATA_EMISSAO = ?, DATA_SAIDA_ENTRADA = ?, DATA_CADASTRO = ?, SITUACAO_NFE = 'N',
        TOTAL_PRODUTOS = ?, TOTAL_NF = ?, VAL_PROD_MANIP = ?, VEND1 = ?, CANCELADA = ?, OBSERVACOES = ?`,
    [filial, numero++, transacao, cliente, data, data, data, total, total, total, vendedor, cancelada, MARCA]);
    await u.inserir('principal', 'vend_nf', [{ COD_NF: r.insertId, VENDEDOR: vendedor, SEQ: 1, BASE_PROD: total }]);
  };
  // Histórico: uma nota a cada ~30 dias nos 14 meses antes da última compra (valor variando ±20%)
  const historico = async (cliente, vendedor, ultimaHaDias, mensal, { filial = 1, transacao = 1, meses = 14 } = {}) => {
    for (let m = meses; m >= 0; m--) {
      const fator = 0.8 + ((cliente * 7 + m * 13) % 41) / 100;
      await nota({ cliente, vendedor, filial, transacao, data: u.dia(-(ultimaHaDias + m * 30)), total: Math.round(mensal * fator * 100) / 100 });
    }
  };

  let criados = 0;
  for (const [i, [nome, fantasia, pessoa, cidade, vendedor, rede, ativ, caso, mensal]] of CLIENTES.entries()) {
    const [ibge, nomeCidade, uf, cep] = CIDADES[cidade];
    let [existente] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_clie')} WHERE NOME = ?`, [nome]);
    let codigo = existente && existente.CODIGO;
    if (!codigo) {
      const r = await u.api('POST', '/cliente', {
        tipo: pessoa, doc: documento(pessoa, i), nome, apelido: fantasia, rg: pessoa === 'J' ? 'ISENTO' : `${u.digitos(1)}.${u.digitos(3)}.${u.digitos(3)}-${u.digitos(1)}`,
        telefone: pessoa === 'J' ? u.fixo() : '', telefone_res: '', celular: u.celular(), email: u.emailDe(fantasia), email_fiscal: '', site: '',
        cep: `${cep}${String(100 + i).slice(-3)}`, endereco: 'Rua das Palmeiras', numero: String(100 + i * 7), complemento: '', bairro: 'Centro',
        cidade: nomeCidade, estado: uf, codigo_ibge: ibge, pais: 'Brasil', ativo: 'S', vendedor_id: vendedor, rede_grupo_id: rede ? redes[rede - 1] || 0 : 0, contatos: [],
      });
      codigo = u.idDe(r);
      criados++;
    }
    await u.sql(`UPDATE ${T('publico', 'cad_clie')} SET ATIV_EMPR = ?, BLOQUEADO = ?, CLIENTE_CONTATO = ?, MIDIA_CRM_ID = ?, CAMPANHA_CRM_ID = ?,
        DATA_CADASTRO = ? WHERE CODIGO = ?`, [ativ, caso.bloqueado ? 'S' : 'N', caso.prospect ? 'S' : 'N',
      midias.length ? midias[i % midias.length].id : 0, campanhas.length && i % 3 === 0 ? campanhas[i % campanhas.length].id : 0, u.dia(-900), codigo]);

    if (caso.dias !== undefined) await historico(codigo, vendedor, caso.dias, mensal);
    if (caso.cancelada) await nota({ cliente: codigo, vendedor, data: u.dia(-caso.cancelada), total: mensal, cancelada: 'S' });
    if (caso.entrada) await nota({ cliente: codigo, vendedor, data: u.dia(-caso.entrada), total: mensal, transacao: 8 });
    if (caso.futura) await nota({ cliente: codigo, vendedor, data: u.dia(caso.futura), total: mensal });
    if (caso.empresa2) await historico(codigo, vendedor, caso.empresa2, mensal, { filial: 2, transacao: 20, meses: 6 });
    if (caso.reativado) {
      await historico(codigo, vendedor, caso.reativado[0], mensal, { meses: 10 });
      await nota({ cliente: codigo, vendedor, data: u.dia(-caso.reativado[1]), total: mensal * 1.4 });
    }
    // Última compra do cadastro como o desktop grava (a do Horizonte Sul veio de outro cliente da rede/grupo)
    const [n] = await u.sql(`SELECT MIN(DATA_EMISSAO) p, MAX(DATA_EMISSAO) m FROM ${T('principal', 'cad_nf')} WHERE CLI_FOR = 'C' AND CODIGO_CLI_FOR = ? AND CANCELADA <> 'S'`, [codigo]);
    const ultimaCadastro = nome.startsWith('Incorporadora Horizonte') ? u.dia(-35) : (n && n.m) || '1899-12-30';
    await u.sql(`UPDATE ${T('publico', 'cad_clie')} SET PRIMEIRA_COMPRA = ?, ULTIMA_COMPRA = ? WHERE CODIGO = ?`, [(n && n.p) || '1899-12-30', ultimaCadastro, codigo]);
  }

  // Dias de risco e de inativo da empresa 1 (os padrões, gravados para aparecerem na tela de parâmetros)
  if ((await u.sql(`SELECT COUNT(*) q FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'empresa_parametros' AND COLUMN_NAME = 'reativacao_dias_risco'`, [`${u.PREFIXO}_principal`]))[0].q) {
    const [linha] = await u.sql(`SELECT id FROM ${T('principal', 'empresa_parametros')} WHERE empresa_id = 1`);
    if (linha) await u.sql(`UPDATE ${T('principal', 'empresa_parametros')} SET reativacao_dias_risco = 90, reativacao_dias_inativo = 180 WHERE empresa_id = 1`);
  }

  // Permissões: Rafael (própria carteira, com valores) e Juliana (todos os vendedores, sem valores e sem 477.02)
  const conceder = async (vendedor, opcoes) => {
    for (const p of opcoes) {
      await u.sql(`INSERT INTO ${T('principal', 'permissoes')} (VENDEDOR, OPCOES) SELECT ?, ? FROM DUAL
          WHERE NOT EXISTS (SELECT 1 FROM ${T('principal', 'permissoes')} WHERE VENDEDOR = ? AND OPCOES = ?)`, [vendedor, p, vendedor, p]);
    }
  };
  await conceder(3, ['394.01', '394.04', '477.01']);
  await conceder(4, ['394.01', '001.18', '477.01']);

  if (ctx.contagem) ctx.contagem['reativação de clientes'] = CLIENTES.length;
  return criados;
}

module.exports = { gerar };
