// Seguradoras, Tipos de serviços (LC 116/03) e Regras de desconto (pela API, para o histórico ter alterações reais).
//   - seguradoras: três, uma alterada (histórico) e uma sem CNPJ (filtro pronto "Sem CNPJ");
//   - tipos de serviços: cinco itens da LC 116, um alterado e dois usados em serviços (exclusão bloqueada → 409);
//   - regras de desconto: geral, condicional por grupo, específica por grupos, por marcas, não aplicável, com validade
//     encerrada e regras por empresa — só a empresa 1, só a empresa 2 e as duas — para mostrar a visibilidade por
//     empresa: o Rafael (3, só a empresa 1) vê as gerais, a da empresa 1 e a das duas (com "+ 1 empresa não liberada");
//     a Carla (2, só a empresa 2) vê a da empresa 2; os dois só consultam (487.01).
// Reexecutável: o que já existe (pelo nome/código/descrição) não é criado de novo.
const u = require('./util');

const SEGURADORAS = [
  { nome: 'Proteção Total Seguros S.A.', cnpj: '11222333000181', nome_responsavel: 'Exemplo Materiais de Construção', cpf_responsavel: '', numero_apolice: 'RCTRC-2026-0042', numero_averbacao: 'AV-77810', depois: { numero_averbacao: 'AV-77811' } },
  { nome: 'Caminho Seguro Seguradora', cnpj: '', nome_responsavel: 'Exemplo Distribuidora', cpf_responsavel: '', numero_apolice: 'RCF-DC-1188', numero_averbacao: '' },
  { nome: 'Rota Firme Seguros', cnpj: '', nome_responsavel: '', cpf_responsavel: '52998224725', numero_apolice: 'AP-55120', numero_averbacao: 'AV-90031' },
];

const TIPOS = [
  { cod_lista: '7.02', descricao: 'Execução de obras de construção civil, hidráulica ou elétrica', servicos: [1, 2] },
  { cod_lista: '14.01', descricao: 'Manutenção e conserto de máquinas e equipamentos', servicos: [9], depois: { descricao: 'Manutenção, conserto e revisão de máquinas e equipamentos' } },
  { cod_lista: '14.06', descricao: 'Instalação e montagem de aparelhos e equipamentos' },
  { cod_lista: '1.07', descricao: 'Suporte técnico em informática' },
  { cod_lista: '17.01', descricao: 'Assessoria ou consultoria' },
];

const REGRA = (descricao, extra = {}) => ({
  descricao, tipo_desconto: 'PERCENTUAL', valor_desconto: '5', tipo_quantidade: 'ACIMA', quantidade: '2', aplicar_produtos: 'TODOS',
  validade: 'INDEFINIDA', data_validade: '', produtos: { tipo: 'G' }, empresas: { tipo: 'GERAL', itens: [] }, ...extra,
});
const tipos = (...i) => Array.from({ length: 10 }, (_, k) => i.includes(k));
const REGRAS = [
  REGRA('Leve 3 ou mais: 3% em toda a loja', { valor_desconto: '3' }),
  REGRA('Cimento e argamassa: 5% acima de 10 sacos', { quantidade: '10', produtos: { tipo: 'C', condicional: { grupo: 1, tipos: tipos(0, 8) } } }),
  REGRA('Pintura e EPI: R$ 2,00 a cada 4 itens', { tipo_desconto: 'VALOR', valor_desconto: '2', tipo_quantidade: 'CADA', quantidade: '4', produtos: { tipo: 'E', lista: 'G', itens: [{ codigo: 11 }, { codigo: 18 }] } }),
  REGRA('Tintas Aurora: 8% acima de 6 latas', { valor_desconto: '8', quantidade: '6', aplicar_produtos: 'ULTIMO', produtos: { tipo: 'E', lista: 'M', itens: [{ codigo: 5 }] }, depois: { valor_desconto: '7' } }),
  REGRA('Queima de estoque de outubro', { valor_desconto: '10', validade: 'DEFINIDA', data_validade: u.dia(-20), produtos: { tipo: 'E', lista: 'G', itens: [{ codigo: 13 }] } }),
  REGRA('Campanha suspensa (não aplicável)', { produtos: { tipo: 'N' } }),
  REGRA('Loja Maringá: 4% acima de 5 itens', { valor_desconto: '4', quantidade: '5', empresas: { tipo: 'ESPECIFICO', itens: [{ codigo: 1 }] } }),
  REGRA('Londrina: 6% acima de 8 itens', { valor_desconto: '6', quantidade: '8', empresas: { tipo: 'ESPECIFICO', itens: [{ codigo: 2 }] } }),
  REGRA('Maringá e Londrina: 2% a cada 10 itens', { valor_desconto: '2', tipo_quantidade: 'CADA', quantidade: '10', validade: 'DEFINIDA', data_validade: u.dia(90), empresas: { tipo: 'ESPECIFICO', itens: [{ codigo: 1 }, { codigo: 2 }] } }),
];

async function gerar(ctx) {
  const T = u.T;

  // Seguradoras
  let seguradoras = 0;
  for (const s of SEGURADORAS) {
    const [existe] = await u.sql(`SELECT ID FROM ${T('principal', 'seguradora')} WHERE NOME = ?`, [s.nome]);
    if (existe) continue;
    const { depois, ...corpo } = s;
    const r = await u.api('POST', '/seguradora/', corpo);
    if (depois) await u.api('PUT', `/seguradora/${r.codigo}`, { ...corpo, ...depois });
    seguradoras++;
  }

  // Tipos de serviços (o código LC é gravado com 5 posições, " 7.02")
  let tiposCriados = 0;
  for (const t of TIPOS) {
    let [existe] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'tipos_serv')} WHERE TRIM(COD_LISTA) = ?`, [t.cod_lista]);
    if (!existe) {
      const r = await u.api('POST', '/tipo_servico/', { cod_lista: t.cod_lista, descricao: t.descricao });
      if (t.depois) await u.api('PUT', `/tipo_servico/${r.codigo}`, { cod_lista: t.cod_lista, ...t.depois });
      [existe] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'tipos_serv')} WHERE TRIM(COD_LISTA) = ?`, [t.cod_lista]);
      tiposCriados++;
    }
    // Serviços do demo com o tipo (para a coluna "Serviços" e a exclusão bloqueada)
    if (t.servicos) await u.sql(`UPDATE ${T('publico', 'cad_serv')} SET TIPO_SERV = ? WHERE CODIGO IN (?) AND TIPO_SERV = 0`, [existe.CODIGO, t.servicos]);
  }

  // Regras de desconto
  let regras = 0;
  for (const r of REGRAS) {
    const [existe] = await u.sql(`SELECT ID FROM ${T('publico', 'regras_desconto')} WHERE DESCRICAO = ?`, [r.descricao]);
    if (existe) continue;
    const { depois, ...corpo } = r;
    const criada = await u.api('POST', '/regra_desconto/', corpo);
    if (depois) await u.api('PUT', `/regra_desconto/${criada.codigo}`, { ...corpo, ...depois });
    regras++;
  }
  // Rafael (empresa 1) e Carla (empresa 2) só consultam as regras de desconto
  for (const vendedor of [2, 3]) await u.sql(`INSERT IGNORE INTO ${T('principal', 'permissoes')} (VENDEDOR, OPCOES) VALUES (?, '487.01')`, [vendedor]);

  ctx.contagem['Seguradoras'] = seguradoras;
  ctx.contagem['Tipos de serviços'] = tiposCriados;
  ctx.contagem['Regras de desconto'] = regras;
}

module.exports = { gerar };
