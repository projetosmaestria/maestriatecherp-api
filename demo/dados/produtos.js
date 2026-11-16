// Cadastros de produtos (pela API demo, com auditoria): unidades de medida, marcas, categorias, grupos,
// subgrupos, características de grade, grades e produtos — um comércio de materiais de construção.
const u = require('./util');

const UNIDADES = [
  ['UN', 'Unidade', 'UN', 'Unidade', 'Quantidade'], ['PC', 'Peça', 'UN', 'Unidade', 'Quantidade'], ['CX', 'Caixa', 'CX', 'Caixa', 'Quantidade'],
  ['PCT', 'Pacote', 'PCT', 'Pacote', 'Quantidade'], ['KG', 'Quilograma', 'KG', 'Quilograma', 'Peso', 'S'], ['G', 'Grama', 'G', 'Grama', 'Peso', 'S'],
  ['M', 'Metro', 'M', 'Metro', 'Comprimento'], ['M2', 'Metro quadrado', 'M2', 'Metro quadrado', 'Área'], ['M3', 'Metro cúbico', 'M3', 'Metro cúbico', 'Volume'],
  ['L', 'Litro', 'L', 'Litro', 'Volume'], ['GL', 'Galão 3,6 L', 'UN', 'Unidade', 'Volume'], ['LT', 'Lata 18 L', 'UN', 'Unidade', 'Volume'],
  ['SC', 'Saco', 'SC', 'Saco', 'Quantidade'], ['RL', 'Rolo', 'RL', 'Rolo', 'Comprimento'], ['BR', 'Barra 6 m', 'UN', 'Unidade', 'Comprimento'],
  ['PAR', 'Par (2 unidades)', 'PAR', 'Par', 'Quantidade'], ['JG', 'Jogo', 'JG', 'Jogo', 'Quantidade'], ['MIL', 'Milheiro', 'MIL', 'Milheiro', 'Quantidade'],
  ['TB', 'Tubo (bisnaga)', 'UN', 'Unidade', 'Quantidade'], ['KIT', 'Kit (conjunto)', 'UN', 'Unidade', 'Quantidade'],
];

const MARCAS = ['Ferrabrás', 'Construmax', 'Aço Forte', 'Hidrotec', 'Tintas Aurora', 'Brilho Elétrica', 'Ponta Fina Ferramentas', 'Cimentex', 'Vedamais',
  'Jardim Vivo', 'Protege EPI', 'Luminar', 'Ferragens Âncora', 'Pisoforte', 'Madeirense', 'Telhabrás', 'Fixapro', 'Metalúrgica Ouro Verde', 'Casa & Obra', 'Duraflex'];

const CATEGORIAS = ['Material básico', 'Hidráulica', 'Elétrica', 'Ferramentas', 'Pintura', 'Fixação', 'Ferragens', 'Louças e metais', 'Pisos e revestimentos',
  'Madeiras', 'Coberturas', 'Segurança (EPI)', 'Jardinagem', 'Iluminação', 'Utilidades domésticas'];

// grupo -> [categoria, subgrupos]
const GRUPOS = [
  ['Cimento e argamassa', 'Material básico', ['Cimento', 'Argamassa', 'Rejunte', 'Cal']],
  ['Areia, pedra e tijolos', 'Material básico', ['Areia', 'Pedra brita', 'Tijolo e bloco']],
  ['Tubos e conexões', 'Hidráulica', ['Tubos soldáveis', 'Conexões soldáveis', 'Esgoto']],
  ['Registros e válvulas', 'Hidráulica', ['Registros', 'Válvulas e sifões']],
  ['Fios e cabos', 'Elétrica', ['Fios flexíveis', 'Cabos PP']],
  ['Disjuntores e quadros', 'Elétrica', ['Disjuntores', 'Quadros de distribuição']],
  ['Tomadas e interruptores', 'Elétrica', ['Tomadas', 'Interruptores']],
  ['Ferramentas manuais', 'Ferramentas', ['Martelos e marretas', 'Chaves', 'Alicates', 'Trenas e níveis']],
  ['Ferramentas elétricas', 'Ferramentas', ['Furadeiras', 'Esmerilhadeiras', 'Serras']],
  ['Tintas e vernizes', 'Pintura', ['Tinta acrílica', 'Esmalte sintético', 'Verniz']],
  ['Acessórios de pintura', 'Pintura', ['Rolos e pincéis', 'Lixas', 'Massas']],
  ['Parafusos e pregos', 'Fixação', ['Parafusos', 'Pregos', 'Buchas']],
  ['Fechaduras e dobradiças', 'Ferragens', ['Fechaduras', 'Dobradiças']],
  ['Louças sanitárias', 'Louças e metais', ['Vasos sanitários', 'Lavatórios']],
  ['Metais sanitários', 'Louças e metais', ['Torneiras', 'Chuveiros']],
  ['Pisos cerâmicos', 'Pisos e revestimentos', ['Piso', 'Revestimento de parede']],
  ['Telhas e calhas', 'Coberturas', ['Telhas de fibrocimento', 'Calhas e rufos']],
  ['EPI', 'Segurança (EPI)', ['Luvas', 'Óculos e protetores', 'Botinas']],
  ['Jardinagem', 'Jardinagem', ['Mangueiras', 'Ferramentas de jardim']],
  ['Lâmpadas e luminárias', 'Iluminação', ['Lâmpadas LED', 'Refletores']],
];

const CARACTERISTICAS = [
  ['Cor', 'Cor', ['Branco', 'Preto', 'Cinza', 'Azul', 'Vermelho', 'Amarelo', 'Verde', 'Marrom', 'Gelo', 'Areia', 'Palha', 'Marfim']],
  ['Voltagem', 'Volt.', ['127 V', '220 V', 'Bivolt']],
  ['Tamanho de luva', 'Tam.', ['P', 'M', 'G', 'GG']],
  ['Numeração de calçado', 'Num.', ['37', '38', '39', '40', '41', '42', '43', '44']],
  ['Bitola do fio', 'Bitola', ['1,5 mm²', '2,5 mm²', '4 mm²', '6 mm²', '10 mm²']],
  ['Diâmetro do tubo', 'Diâm.', ['20 mm', '25 mm', '32 mm', '40 mm', '50 mm']],
  ['Bitola em polegadas', 'Pol.', ['1/2"', '3/4"', '1"', '1.1/4"']],
  ['Corrente do disjuntor', 'Corr.', ['10 A', '16 A', '20 A', '25 A', '32 A', '40 A']],
  ['Comprimento', 'Compr.', ['10 m', '15 m', '20 m', '25 m', '50 m', '100 m']],
  ['Capacidade', 'Cap.', ['0,9 L', '3,6 L', '18 L']],
  ['Grão da lixa', 'Grão', ['60', '80', '100', '120', '150', '220']],
  ['Acabamento', 'Acab.', ['Fosco', 'Acetinado', 'Semibrilho', 'Brilhante']],
  ['Potência', 'Pot.', ['9 W', '12 W', '15 W', '20 W', '30 W', '50 W']],
  ['Medida do parafuso', 'Medida', ['3,5 x 25', '4,0 x 40', '4,5 x 50', '5,0 x 60', '6,0 x 70']],
  ['Formato do piso', 'Formato', ['45 x 45', '60 x 60', '32 x 57', '20 x 120']],
];

// [descrição, grupo, subgrupo, marca, NCM, unidade(s) de saída/entrada, preço varejo, CEST]
const PRODUTOS = [
  ['Cimento CP II-E 32 50 kg', 'Cimento e argamassa', 'Cimento', 'Cimentex', '25232910', ['SC'], 38.9],
  ['Argamassa colante AC-I 20 kg', 'Cimento e argamassa', 'Argamassa', 'Cimentex', '32141010', ['SC'], 19.5],
  ['Argamassa colante AC-III 20 kg', 'Cimento e argamassa', 'Argamassa', 'Construmax', '32141010', ['SC'], 42.9],
  ['Rejunte flexível cinza platina 1 kg', 'Cimento e argamassa', 'Rejunte', 'Vedamais', '32141010', ['KG'], 14.9],
  ['Cal hidratada CH-III 20 kg', 'Cimento e argamassa', 'Cal', 'Construmax', '25223000', ['SC'], 17.8],
  ['Areia média lavada', 'Areia, pedra e tijolos', 'Areia', '', '25051000', ['M3'], 145],
  ['Pedra brita nº 1', 'Areia, pedra e tijolos', 'Pedra brita', '', '25171000', ['M3'], 160],
  ['Bloco de concreto 14 x 19 x 39', 'Areia, pedra e tijolos', 'Tijolo e bloco', 'Construmax', '68101900', ['UN', 'MIL'], 3.95],
  ['Tubo PVC soldável 25 mm barra 6 m', 'Tubos e conexões', 'Tubos soldáveis', 'Hidrotec', '39172300', ['BR'], 24.9],
  ['Tubo PVC esgoto 100 mm barra 6 m', 'Tubos e conexões', 'Esgoto', 'Hidrotec', '39172300', ['BR'], 69.9],
  ['Joelho PVC soldável 90° 25 mm', 'Tubos e conexões', 'Conexões soldáveis', 'Hidrotec', '39174090', ['UN'], 1.6],
  ['Registro de gaveta 3/4" bruto', 'Registros e válvulas', 'Registros', 'Metalúrgica Ouro Verde', '84818019', ['UN'], 54.9],
  ['Sifão sanfonado universal', 'Registros e válvulas', 'Válvulas e sifões', 'Hidrotec', '39229000', ['UN'], 12.9],
  ['Cabo PP 2 x 2,5 mm² rolo 50 m', 'Fios e cabos', 'Cabos PP', 'Brilho Elétrica', '85444900', ['RL', 'M'], 289],
  ['Disjuntor DIN bipolar 32 A', 'Disjuntores e quadros', 'Disjuntores', 'Brilho Elétrica', '85362000', ['UN'], 39.9],
  ['Quadro de distribuição 12 disjuntores embutir', 'Disjuntores e quadros', 'Quadros de distribuição', 'Brilho Elétrica', '85371090', ['UN'], 89.9],
  ['Tomada 2P+T 10 A branca', 'Tomadas e interruptores', 'Tomadas', 'Brilho Elétrica', '85366910', ['UN'], 11.5],
  ['Interruptor simples 10 A branco', 'Tomadas e interruptores', 'Interruptores', 'Brilho Elétrica', '85365090', ['UN'], 9.9],
  ['Martelo de unha 27 mm cabo de madeira', 'Ferramentas manuais', 'Martelos e marretas', 'Ponta Fina Ferramentas', '82052000', ['UN'], 36.9],
  ['Jogo de chaves de fenda e Phillips 6 peças', 'Ferramentas manuais', 'Chaves', 'Ponta Fina Ferramentas', '82054000', ['JG'], 44.9],
  ['Alicate universal 8"', 'Ferramentas manuais', 'Alicates', 'Ponta Fina Ferramentas', '82032000', ['UN'], 32.5],
  ['Trena de aço 5 m', 'Ferramentas manuais', 'Trenas e níveis', 'Ferrabrás', '90178010', ['UN'], 21.9],
  ['Esmerilhadeira angular 4.1/2" 850 W', 'Ferramentas elétricas', 'Esmerilhadeiras', 'Ferrabrás', '84672900', ['UN'], 289.9],
  ['Serra circular 7.1/4" 1400 W', 'Ferramentas elétricas', 'Serras', 'Ferrabrás', '84672200', ['UN'], 499],
  ['Esmalte sintético brilhante branco 3,6 L', 'Tintas e vernizes', 'Esmalte sintético', 'Tintas Aurora', '32089010', ['GL'], 119.9],
  ['Verniz marítimo 3,6 L', 'Tintas e vernizes', 'Verniz', 'Tintas Aurora', '32089010', ['GL'], 139.9],
  ['Rolo de lã 23 cm com cabo', 'Acessórios de pintura', 'Rolos e pincéis', 'Casa & Obra', '96034090', ['UN'], 24.9],
  ['Massa corrida PVA 25 kg', 'Acessórios de pintura', 'Massas', 'Tintas Aurora', '32141020', ['LT'], 79.9],
  ['Prego 17 x 27 com cabeça', 'Parafusos e pregos', 'Pregos', 'Fixapro', '73170090', ['KG'], 18.9],
  ['Bucha de nylon nº 8 (pacote 100)', 'Parafusos e pregos', 'Buchas', 'Fixapro', '39269090', ['PCT'], 12.9],
  ['Fechadura externa cromada', 'Fechaduras e dobradiças', 'Fechaduras', 'Ferragens Âncora', '83014000', ['UN'], 98.9],
  ['Dobradiça 3" cromada (par)', 'Fechaduras e dobradiças', 'Dobradiças', 'Ferragens Âncora', '83021000', ['PAR'], 15.9],
  ['Vaso sanitário com caixa acoplada branco', 'Louças sanitárias', 'Vasos sanitários', 'Casa & Obra', '69101000', ['UN'], 459],
  ['Torneira de cozinha bica móvel', 'Metais sanitários', 'Torneiras', 'Metalúrgica Ouro Verde', '84818019', ['UN'], 129.9],
  ['Chuveiro elétrico 5500 W 220 V', 'Metais sanitários', 'Chuveiros', 'Luminar', '85161000', ['UN'], 89.9],
  ['Piso cerâmico 60 x 60 acetinado (caixa 2,16 m²)', 'Pisos cerâmicos', 'Piso', 'Pisoforte', '69072300', ['M2', 'CX'], 39.9],
  ['Telha de fibrocimento 2,44 x 1,10 m 6 mm', 'Telhas e calhas', 'Telhas de fibrocimento', 'Telhabrás', '68118200', ['UN'], 69.9],
  ['Óculos de proteção incolor', 'EPI', 'Óculos e protetores', 'Protege EPI', '90049010', ['UN'], 9.9],
  ['Mangueira de jardim 1/2" 30 m', 'Jardinagem', 'Mangueiras', 'Jardim Vivo', '39173900', ['UN'], 89.9],
  ['Refletor LED 50 W branco frio', 'Lâmpadas e luminárias', 'Refletores', 'Luminar', '94054200', ['UN'], 59.9],
];

// Grades: [descrição, grupo, subgrupo, marca, NCM, unidade, preço, [características]]
const GRADES = [
  ['Tinta acrílica premium fosca', 'Tintas e vernizes', 'Tinta acrílica', 'Tintas Aurora', '32091010', 'LT', 389.9, ['Cor', 'Capacidade'], [['Branco', 'Gelo', 'Areia', 'Palha', 'Marfim'], ['3,6 L', '18 L']]],
  ['Tinta acrílica econômica', 'Tintas e vernizes', 'Tinta acrílica', 'Construmax', '32091010', 'LT', 199.9, ['Cor'], [['Branco', 'Gelo', 'Cinza', 'Amarelo']]],
  ['Esmalte sintético premium', 'Tintas e vernizes', 'Esmalte sintético', 'Tintas Aurora', '32089010', 'GL', 124.9, ['Cor', 'Acabamento'], [['Branco', 'Preto', 'Cinza', 'Azul'], ['Fosco', 'Brilhante']]],
  ['Fio flexível 750 V rolo 100 m', 'Fios e cabos', 'Fios flexíveis', 'Brilho Elétrica', '85444900', 'RL', 219, ['Bitola do fio', 'Cor'], [['1,5 mm²', '2,5 mm²', '4 mm²', '6 mm²'], ['Preto', 'Azul', 'Vermelho', 'Verde']]],
  ['Disjuntor DIN unipolar', 'Disjuntores e quadros', 'Disjuntores', 'Brilho Elétrica', '85362000', 'UN', 14.9, ['Corrente do disjuntor'], [['10 A', '16 A', '20 A', '25 A', '32 A', '40 A']]],
  ['Furadeira de impacto 650 W', 'Ferramentas elétricas', 'Furadeiras', 'Ferrabrás', '84672100', 'UN', 239.9, ['Voltagem'], [['127 V', '220 V']]],
  ['Parafusadeira e furadeira a bateria 12 V', 'Ferramentas elétricas', 'Furadeiras', 'Ponta Fina Ferramentas', '84672100', 'UN', 349.9, ['Voltagem'], [['Bivolt']]],
  ['Luva de vaqueta', 'EPI', 'Luvas', 'Protege EPI', '42032100', 'PAR', 16.9, ['Tamanho de luva'], [['P', 'M', 'G', 'GG']]],
  ['Luva nitrílica multiuso', 'EPI', 'Luvas', 'Protege EPI', '40151900', 'PAR', 8.9, ['Tamanho de luva', 'Cor'], [['P', 'M', 'G'], ['Azul', 'Verde']]],
  ['Botina de segurança com biqueira', 'EPI', 'Botinas', 'Protege EPI', '64034000', 'PAR', 119.9, ['Numeração de calçado'], [['38', '39', '40', '41', '42', '43', '44']]],
  ['Tubo PVC soldável barra 6 m', 'Tubos e conexões', 'Tubos soldáveis', 'Hidrotec', '39172300', 'BR', 22.9, ['Diâmetro do tubo'], [['20 mm', '25 mm', '32 mm', '40 mm', '50 mm']]],
  ['Lixa d\'água', 'Acessórios de pintura', 'Lixas', 'Casa & Obra', '68052000', 'UN', 2.4, ['Grão da lixa'], [['80', '100', '120', '150', '220']]],
  ['Lâmpada LED bulbo', 'Lâmpadas e luminárias', 'Lâmpadas LED', 'Luminar', '85395000', 'UN', 9.9, ['Potência'], [['9 W', '12 W', '15 W', '20 W']]],
  ['Parafuso chipboard cabeça chata (caixa 500)', 'Parafusos e pregos', 'Parafusos', 'Fixapro', '73181500', 'CX', 34.9, ['Medida do parafuso'], [['3,5 x 25', '4,0 x 40', '4,5 x 50', '5,0 x 60']]],
  ['Mangueira trançada para jardim', 'Jardinagem', 'Mangueiras', 'Jardim Vivo', '39173900', 'UN', 59.9, ['Comprimento'], [['15 m', '20 m', '25 m', '50 m']]],
  ['Registro de pressão cromado', 'Registros e válvulas', 'Registros', 'Metalúrgica Ouro Verde', '84818019', 'UN', 79.9, ['Bitola em polegadas'], [['1/2"', '3/4"', '1"']]],
];

async function ncm(codigo) {
  const [l] = await u.sql(`SELECT MIN(CODIGO) codigo FROM ${u.T('publico', 'class_fiscal')} WHERE REPLACE(NCM, '.', '') = ?`, [codigo]);
  if (l && l.codigo) return l.codigo;
  const [p] = await u.sql(`SELECT MIN(CODIGO) codigo FROM ${u.T('publico', 'class_fiscal')} WHERE REPLACE(NCM, '.', '') LIKE ?`, [codigo.slice(0, 4) + '%']);
  return p.codigo;
}

async function gerar(ctx) {
  const id = {};
  // Unidades de medida
  id.unid = {};
  for (const [sigla, descricao, st, dt, tipo, balanca] of UNIDADES) {
    const r = await u.api('POST', '/unidade_medida', { sigla, descricao, sigla_unidade_tributaria: st, descricao_unidade_tributaria: dt, tipo_medida: tipo, utiliza_balanca: balanca === 'S' ? 'S' : 'N', unidade_balanca: 'tpvPeso', ativo: 'S' });
    id.unid[sigla] = u.idDe(r);
  }
  await u.api('PUT', `/unidade_medida/${id.unid.G}`, { sigla: 'G', descricao: 'Grama', sigla_unidade_tributaria: 'G', descricao_unidade_tributaria: 'Grama', tipo_medida: 'Peso', utiliza_balanca: 'S', unidade_balanca: 'tpvPeso', ativo: 'N' });
  await u.api('PUT', `/unidade_medida/${id.unid.GL}`, { sigla: 'GL', descricao: 'Galão 3,6 litros', sigla_unidade_tributaria: 'UN', descricao_unidade_tributaria: 'Unidade', tipo_medida: 'Volume', utiliza_balanca: 'N', unidade_balanca: 'tpvPeso', ativo: 'S' });

  // Marcas
  id.marca = {};
  for (const m of MARCAS) id.marca[m] = u.idDe(await u.api('POST', '/marca', { descricao: m, ativo: 'S' }));
  await u.api('PUT', `/marca/${id.marca.Duraflex}`, { descricao: 'Duraflex', ativo: 'N' });
  await u.api('PUT', `/marca/${id.marca['Casa & Obra']}`, { descricao: 'Casa & Obra Utilidades', ativo: 'S' });

  // Categorias
  id.cat = {};
  for (const c of CATEGORIAS) id.cat[c] = u.idDe(await u.api('POST', '/categoria', { descricao: c, ativo: 'S' }));
  await u.api('PUT', `/categoria/${id.cat['Utilidades domésticas']}`, { descricao: 'Utilidades domésticas', ativo: 'N' });
  await u.api('PUT', `/categoria/${id.cat.Coberturas}`, { descricao: 'Coberturas e telhados', ativo: 'S' });

  // Grupos e subgrupos
  id.grupo = {}; id.sub = {};
  for (const [nome, cat, subs] of GRUPOS) {
    const g = u.idDe(await u.api('POST', '/grupo', { nome, nome_reduzido: nome.split(' ')[0], categoria_produto_id: id.cat[cat], ativo: 'S' }));
    id.grupo[nome] = g;
    for (const s of subs) {
      const r = await u.api('POST', '/subgrupo', { descricao: s, descricao_reduzida: s.slice(0, 20), cod_grupo: g, ativo: 'S' });
      id.sub[nome + '|' + s] = { id: u.idDe(r, 'id'), codigo: Number((r && (r.codigo ?? (r.data && r.data.codigo))) || 0) };
    }
  }
  await u.api('PUT', `/grupo/${id.grupo.Jardinagem}`, { nome: 'Jardinagem', nome_reduzido: 'Jardim', categoria_produto_id: id.cat.Jardinagem, ativo: 'S' });
  await u.api('PUT', `/grupo/${id.grupo['Pisos cerâmicos']}`, { nome: 'Pisos cerâmicos', nome_reduzido: 'Pisos', categoria_produto_id: id.cat['Pisos e revestimentos'], ativo: 'N' });
  const subAlt = id.sub['Areia, pedra e tijolos|Tijolo e bloco'];
  if (subAlt && subAlt.id) await u.api('PUT', `/subgrupo/${subAlt.id}`, { descricao: 'Tijolos e blocos', descricao_reduzida: 'Tijolos e blocos', cod_grupo: id.grupo['Areia, pedra e tijolos'], ativo: 'S' }, { tolerar: true });
  const subInat = id.sub['Ferramentas manuais|Trenas e níveis'];
  if (subInat && subInat.id) await u.api('PUT', `/subgrupo/${subInat.id}`, { descricao: 'Trenas e níveis', descricao_reduzida: 'Trenas e níveis', cod_grupo: id.grupo['Ferramentas manuais'], ativo: 'N' }, { tolerar: true });

  // Características de grade
  id.carac = {};
  for (const [descricao, reduzida, valores] of CARACTERISTICAS) {
    const r = await u.api('POST', '/carac_grade', { descricao, descricao_reduzida: reduzida, ordem: null, valores: valores.map((v) => ({ valor: v, valor_reduzido: v })) });
    id.carac[descricao] = u.idDe(r);
  }
  await u.api('PUT', `/carac_grade/${id.carac.Cor}`, { descricao: 'Cor', descricao_reduzida: 'Cor', ordem: 1, valores: CARACTERISTICAS[0][2].concat(['Grafite']).map((v) => ({ valor: v, valor_reduzido: v })) }, { tolerar: true });

  // Produtos simples
  id.produto = [];
  const sub = (g, s) => (id.sub[g + '|' + s] || {}).codigo || 0;
  const catDoGrupo = (g) => id.cat[GRUPOS.find((x) => x[0] === g)[1]];
  for (const [i, [descricao, g, s, m, codNcm, unids, preco]] of PRODUTOS.entries()) {
    const unidades = unids.map((sig, k) => ({
      codunid: id.unid[sig], fator_qtde: k === 0 ? 1 : (sig === 'MIL' ? 1000 : sig === 'CX' ? 2.16 : 50), fator_val: 1,
      padr_ent: (unids.length === 1 || k === 1) ? 'S' : 'N', padr_sai: k === 0 ? 'S' : 'N', fracionavel: ['KG', 'M', 'M2', 'M3'].includes(sig) ? 'S' : 'N',
    }));
    const corpo = {
      descricao, descr_reduz: descricao.slice(0, 60), tipo: 1, ativo: 'S', grupo: id.grupo[g], subgrupo: sub(g, s), marca: m ? id.marca[m] : 0,
      categoria: catDoGrupo(g), class_fiscal: await ncm(codNcm), num_fabricante: '789' + u.digitos(10), num_original: 'REF-' + String(1001 + i),
      origem: '0', estoque_min: u.inteiro(2, 20), estoque_max: u.inteiro(40, 200), mov_saldo: 'S', peso: Number((u.aleatorio() * 30).toFixed(2)),
      unidades, precos: [{ tabela: 1, preco }, { tabela: 2, preco: Number((preco * 0.9).toFixed(2)) }],
    };
    const r = await u.api('POST', '/produto', corpo);
    id.produto.push({ codigo: u.idDe(r), descricao, preco, corpo });
  }
  // Alterações para o histórico: preço, inativação e descrição
  for (const k of [0, 8, 13, 24]) {
    const p = id.produto[k];
    const corpo = { ...p.corpo, precos: [{ tabela: 1, preco: Number((p.preco * 1.06).toFixed(2)) }, { tabela: 2, preco: Number((p.preco * 0.95).toFixed(2)) }] };
    await u.api('PUT', `/produto/${p.codigo}`, corpo, { tolerar: true });
  }
  await u.api('PUT', `/produto/${id.produto[37].codigo}`, { ...id.produto[37].corpo, ativo: 'N' }, { tolerar: true });
  await u.api('PUT', `/produto/${id.produto[23].codigo}`, { ...id.produto[23].corpo, descricao: 'Serra circular 7.1/4" 1400 W com disco', estoque_min: 2 }, { tolerar: true });

  // Grades com variações
  id.grade = [];
  for (const [descricao, g, s, m, codNcm, sig, preco, caracs, valores] of GRADES) {
    const eixos = caracs.map((c) => id.carac[c]);
    const combinar = (listas) => listas.reduce((acc, l) => acc.flatMap((a) => l.map((v) => [...a, v])), [[]]);
    const variacoes = combinar(valores).map((vals) => ({ valores: Object.fromEntries(eixos.map((e, k) => [e, vals[k]])), num_fabricante: '', ativo: 'S' }));
    const corpo = {
      descricao, descr_reduz: descricao.slice(0, 60), tipo: 1, ativo: 'S', grupo: id.grupo[g], subgrupo: sub(g, s), marca: id.marca[m], categoria: catDoGrupo(g),
      class_fiscal: await ncm(codNcm), origem: '0', mov_saldo: 'S', carac_descr: 'C', estoque_min: 0, estoque_max: 0,
      unidades: [{ codunid: id.unid[sig], fator_qtde: 1, fator_val: 1, padr_ent: 'S', padr_sai: 'S', fracionavel: 'N' }],
      precos: [{ tabela: 1, preco }, { tabela: 2, preco: Number((preco * 0.9).toFixed(2)) }],
      eixos, variacoes,
    };
    const r = await u.api('POST', '/grade', corpo);
    id.grade.push({ codigo: u.idDe(r, 'codigo', 'grade'), corpo });
  }
  // Alterações nas grades: inativa uma e reajusta o preço de outra
  if (id.grade[1].codigo) await u.api('PUT', `/grade/${id.grade[1].codigo}`, { ...id.grade[1].corpo, ativo: 'N' }, { tolerar: true });
  if (id.grade[7].codigo) await u.api('PUT', `/grade/${id.grade[7].codigo}`, { ...id.grade[7].corpo, precos: [{ tabela: 1, preco: 18.9 }, { tabela: 2, preco: 16.5 }] }, { tolerar: true });

  // Saldo de estoque por setor (Loja e Depósito), só para a coluna Estoque não ficar zerada nos prints
  // (o saldo real viria das movimentações, que não fazem parte das telas de cadastro)
  const produtos = await u.sql(`SELECT CODIGO codigo, ATIVO ativo FROM ${u.T('publico', 'cad_prod')} ORDER BY CODIGO`);
  const saldos = [];
  for (const p of produtos) {
    if (p.ativo === 'N' || u.chance(0.08)) continue;
    saldos.push({ SETOR: 1, PRODUTO: p.codigo, ESTOQUE: u.inteiro(0, 60), LOCAL_PRODUTO: '' });
    if (u.chance(0.6)) saldos.push({ SETOR: 2, PRODUTO: p.codigo, ESTOQUE: u.inteiro(10, 400), LOCAL_PRODUTO: `Rua ${u.inteiro(1, 8)} - prateleira ${u.inteiro(1, 20)}` });
  }
  // A gravação do produto pela API já cria a linha do setor (saldo zero): atualiza em vez de repetir
  if (saldos.length) {
    await u.sql(`INSERT INTO ${u.T('principal', 'prod_setor')} (SETOR, PRODUTO, ESTOQUE, LOCAL_PRODUTO) VALUES ?
      ON DUPLICATE KEY UPDATE ESTOQUE = VALUES(ESTOQUE), LOCAL_PRODUTO = VALUES(LOCAL_PRODUTO)`, [saldos.map((l) => [l.SETOR, l.PRODUTO, l.ESTOQUE, l.LOCAL_PRODUTO])]);
  }

  ctx.produtos = id;
  ctx.contagem.unidades = UNIDADES.length; ctx.contagem.marcas = MARCAS.length; ctx.contagem.categorias = CATEGORIAS.length;
  ctx.contagem.grupos = GRUPOS.length; ctx.contagem.subgrupos = GRUPOS.reduce((s, g) => s + g[2].length, 0);
  ctx.contagem.caracteristicas = CARACTERISTICAS.length; ctx.contagem.grades = GRADES.length; ctx.contagem.produtos = PRODUTOS.length;
}

module.exports = { gerar };
