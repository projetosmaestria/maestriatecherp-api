// Regiões, sub-regiões, redes/grupos, clientes e fornecedores fictícios (pela API demo, com auditoria).
const u = require('./util');

// Cidades da região (código IBGE, nome, bairros, CEP base)
const CIDADES = [
  [4115200, 'Maringá', ['Zona 7', 'Centro', 'Jardim Alvorada', 'Vila Morangueira', 'Jardim Universitário', 'Parque das Grevíleas', 'Jardim Novo Horizonte'], '870'],
  [4126256, 'Sarandi', ['Centro', 'Jardim Ouro Verde', 'Parque Industrial'], '871'],
  [4117503, 'Paiçandu', ['Centro', 'Jardim Bela Vista'], '871'],
  [4114807, 'Marialva', ['Centro', 'Jardim Paraíso'], '869'],
  [4114203, 'Mandaguari', ['Centro', 'Vila Vardelina'], '868'],
  [4114104, 'Mandaguaçu', ['Centro'], '871'],
  [4102109, 'Astorga', ['Centro', 'Jardim Primavera'], '867'],
  [4116901, 'Nova Esperança', ['Centro'], '876'],
  [4113700, 'Londrina', ['Centro', 'Gleba Palhano', 'Jardim Bandeirantes'], '860'],
  [4101507, 'Arapongas', ['Centro', 'Jardim Bandeirantes'], '867'],
  [4105508, 'Cianorte', ['Zona 1', 'Zona 3'], '872'],
  [4104303, 'Campo Mourão', ['Centro', 'Jardim Lar Paraná'], '873'],
  [4118402, 'Paranavaí', ['Centro', 'Jardim São Jorge'], '877'],
  [4128104, 'Umuarama', ['Zona 2', 'Jardim Cruzeiro'], '875'],
];
const RUAS = ['Rua das Palmeiras', 'Avenida Brasil', 'Rua dos Ipês', 'Rua Pioneiro João Batista', 'Avenida Colombo', 'Rua das Acácias', 'Rua Santos Dumont',
  'Avenida Paraná', 'Rua Rui Barbosa', 'Rua Tiradentes', 'Rua das Hortênsias', 'Avenida Tuiuti', 'Rua Marechal Deodoro', 'Rua Quintino Bocaiúva',
  'Rua Bento Munhoz', 'Rua Joaquim Nabuco', 'Rua Castro Alves', 'Avenida Mandacaru', 'Rua Monteiro Lobato', 'Rua das Margaridas'];

const REGIOES = ['Maringá - Zona Norte', 'Maringá - Zona Sul', 'Maringá - Centro', 'Sarandi e Paiçandu', 'Marialva e Mandaguari', 'Mandaguaçu', 'Astorga e região',
  'Nova Esperança', 'Londrina', 'Arapongas', 'Cianorte', 'Campo Mourão', 'Paranavaí', 'Umuarama', 'Obras e construtoras'];

// sub-região -> [região, cidades (IBGE)]
const SUBREGIOES = [
  ['Zona 7 e Universitário', 'Maringá - Zona Norte', [4115200]], ['Vila Morangueira', 'Maringá - Zona Norte', [4115200]],
  ['Jardim Alvorada', 'Maringá - Zona Norte', [4115200]], ['Grevíleas e Novo Horizonte', 'Maringá - Zona Sul', [4115200]],
  ['Centro e Zona 1', 'Maringá - Centro', [4115200]], ['Sarandi', 'Sarandi e Paiçandu', [4126256]], ['Paiçandu', 'Sarandi e Paiçandu', [4117503]],
  ['Marialva', 'Marialva e Mandaguari', [4114807]], ['Mandaguari', 'Marialva e Mandaguari', [4114203]], ['Mandaguaçu', 'Mandaguaçu', [4114104]],
  ['Astorga', 'Astorga e região', [4102109]], ['Nova Esperança', 'Nova Esperança', [4116901]], ['Londrina - Centro', 'Londrina', [4113700]],
  ['Londrina - Gleba Palhano', 'Londrina', [4113700]], ['Arapongas', 'Arapongas', [4101507]], ['Cianorte', 'Cianorte', [4105508]],
  ['Campo Mourão', 'Campo Mourão', [4104303]], ['Paranavaí', 'Paranavaí', [4118402]], ['Umuarama', 'Umuarama', [4128104]],
  ['Construtoras da região metropolitana', 'Obras e construtoras', [4115200, 4126256, 4117503, 4114807]],
];

// Regiões e sub-regiões incompletas, só para os filtros prontos (sem clientes vinculados)
const REGIOES_EXTRAS = ['Maringá - Expansão', 'Noroeste do Paraná'];
// [nome, região, vendedor, cidades (IBGE)]
const SUBREGIOES_EXTRAS = [
  ['Água Boa', 'Noroeste do Paraná', 0, []],
  ['Atendimento sem rota', '', 0, []],
  ['Iguatemi', 'Maringá - Zona Sul', 2, [4115200]],
];

const REDES = ['Rede Construir Bem', 'Grupo Lar Feliz Imóveis', 'Associação dos Pedreiros Autônomos', 'Rede Casa Pronta', 'Grupo Horizonte Engenharia',
  'Cooperativa dos Eletricistas', 'Rede Pinta Fácil', 'Grupo Morada Verde', 'Construtoras Associadas do Norte', 'Rede Reforma Já',
  'Grupo Família Andrade', 'Rede Escolas Municipais', 'Grupo Condomínios Exemplo', 'Rede Paisagismo & Cia', 'Clube do Instalador'];

const NOMES = ['Ana', 'Bruno', 'Camila', 'Diego', 'Eduarda', 'Fábio', 'Gabriela', 'Heitor', 'Isabela', 'João', 'Larissa', 'Lucas', 'Mariana', 'Mateus',
  'Natália', 'Otávio', 'Patrícia', 'Renato', 'Sabrina', 'Thiago', 'Vanessa', 'Vinícius', 'Aline', 'Caio', 'Débora', 'Felipe', 'Heloísa', 'Igor'];
const SOBRENOMES = ['Albuquerque', 'Barcellos', 'Cardoso', 'Damasceno', 'Esteves', 'Figueiredo', 'Guimarães', 'Hoffmann', 'Lacerda', 'Macedo',
  'Nascimento', 'Pacheco', 'Quintana', 'Rezende', 'Sampaio', 'Teixeira', 'Valadares', 'Werneck', 'Zanella', 'Bittencourt', 'Fontana', 'Moretti'];
const EMPRESAS_CLIENTES = [
  ['Construtora Ipê Amarelo Ltda', 'Ipê Amarelo Construtora'], ['Reformas Bom Lar Eireli', 'Bom Lar Reformas'], ['Edificações Vale Norte Ltda', 'Vale Norte'],
  ['Elétrica Faísca Instalações Ltda', 'Faísca Instalações'], ['Hidráulica Gota Certa ME', 'Gota Certa'], ['Pinturas Arco-Íris Serviços Ltda', 'Arco-Íris Pinturas'],
  ['Condomínio Residencial Jardim das Flores', 'Cond. Jardim das Flores'], ['Paisagismo Folha Verde Ltda', 'Folha Verde Paisagismo'],
  ['Marcenaria Veio da Madeira Ltda', 'Veio da Madeira'], ['Telhados Seguros Coberturas ME', 'Telhados Seguros'], ['Incorporadora Novo Rumo S.A.', 'Novo Rumo'],
  ['Serralheria Ferro Firme Ltda', 'Ferro Firme'], ['Pousada Recanto do Sol Ltda', 'Recanto do Sol'], ['Escola Infantil Pequeno Saber Ltda', 'Pequeno Saber'],
  ['Mercado Bom Preço Exemplo Ltda', 'Mercado Bom Preço'], ['Clínica Bem Viver Exemplo Ltda', 'Clínica Bem Viver'],
];
const FORNECEDORES = [
  ['Cimentex Indústria de Cimentos Ltda', 'Cimentex', 'I'], ['Hidrotec Tubos e Conexões S.A.', 'Hidrotec', 'I'], ['Tintas Aurora Indústria Química Ltda', 'Tintas Aurora', 'I'],
  ['Brilho Materiais Elétricos Ltda', 'Brilho Elétrica', 'I'], ['Ferrabrás Ferramentas do Brasil Ltda', 'Ferrabrás', 'I'], ['Distribuidora Norte Paraná de Materiais Ltda', 'Norte Paraná Distribuidora', 'D'],
  ['Atacado Construmax Distribuição Ltda', 'Construmax Atacado', 'D'], ['Pisoforte Revestimentos Cerâmicos Ltda', 'Pisoforte', 'I'], ['Madeireira Madeirense Ltda', 'Madeirense', 'R'],
  ['Telhabrás Coberturas Ltda', 'Telhabrás', 'I'], ['Fixapro Parafusos e Fixadores Ltda', 'Fixapro', 'I'], ['Protege EPI Equipamentos de Segurança Ltda', 'Protege EPI', 'D'],
  ['Luminar Iluminação Ltda', 'Luminar', 'I'], ['Ferragens Âncora Comércio Ltda', 'Ferragens Âncora', 'D'], ['Metalúrgica Ouro Verde Ltda', 'Ouro Verde Metais', 'I'],
  ['Jardim Vivo Produtos para Jardinagem Ltda', 'Jardim Vivo', 'D'], ['Areal Rio Ivaí Mineração Ltda', 'Areal Rio Ivaí', 'I'], ['Pedreira Serra Azul Ltda', 'Pedreira Serra Azul', 'I'],
  ['Transportes Rápido Exemplo Ltda', 'Rápido Exemplo Transportes', 'P'], ['Logística Caminho Certo Ltda', 'Caminho Certo Logística', 'P'],
  ['Contabilidade Balanço Exato S/S', 'Balanço Exato Contabilidade', 'P'], ['Energia Elétrica Exemplo S.A.', 'Energia Exemplo', 'P'], ['Telecom Conecta Exemplo Ltda', 'Conecta Telecom', 'P'],
  ['Posto Estrada Boa Combustíveis Ltda', 'Posto Estrada Boa', 'R'], ['Gráfica Impressão Fina Ltda', 'Impressão Fina', 'P'], ['Embalagens Papelão Forte Ltda', 'Papelão Forte', 'I'],
  ['Manutenção Predial Mãos à Obra ME', 'Mãos à Obra', 'P'], ['Seguradora Proteção Total Exemplo S.A.', 'Proteção Total Seguros', 'P'], ['Casa & Obra Utilidades Ltda', 'Casa & Obra', 'D'],
  ['Duraflex Mangueiras Ltda', 'Duraflex', 'I'],
];

function endereco() {
  const [ibge, cidade, bairros, cep] = u.chance(0.55) ? CIDADES[0] : u.escolher(CIDADES);
  return { ibge, cidade, bairro: u.escolher(bairros), endereco: u.escolher(RUAS), numero: String(u.inteiro(10, 3999)), cep: `${cep}${u.inteiro(0, 9)}${u.inteiro(0, 9)}-${u.digitos(3)}`, estado: 'PR' };
}
const pessoa = () => `${u.escolher(NOMES)} ${u.escolher(SOBRENOMES)} ${u.escolher(SOBRENOMES)}`;

async function gerar(ctx) {
  const id = {};
  // Regiões e sub-regiões
  id.regiao = {};
  for (const nome of REGIOES) id.regiao[nome] = u.idDe(await u.api('POST', '/regiao', { nome }));
  await u.api('PUT', `/regiao/${id.regiao['Obras e construtoras']}`, { nome: 'Obras e construtoras parceiras' });
  await u.api('PUT', `/regiao/${id.regiao['Mandaguaçu']}`, { nome: 'Mandaguaçu e Ourizona' });
  id.sub = [];
  for (const [i, [nome, regiao, cidades]] of SUBREGIOES.entries()) {
    const r = await u.api('POST', '/subregiao', { nome, regiao_id: id.regiao[regiao], vendedor_id: i % 3 === 0 ? 1 : 2, cidades });
    id.sub.push({ codigo: u.idDe(r), nome, regiao, cidades });
  }
  await u.api('PUT', `/subregiao/${id.sub[1].codigo}`, { nome: 'Vila Morangueira e Jardim Olímpico', regiao_id: id.regiao['Maringá - Zona Norte'], vendedor_id: 2, cidades: [4115200] });
  await u.api('PUT', `/subregiao/${id.sub[19].codigo}`, { nome: SUBREGIOES[19][0], regiao_id: id.regiao['Obras e construtoras'], vendedor_id: 1, cidades: [4115200, 4126256, 4117503, 4114807, 4114203] });
  // Casos dos filtros prontos de Regiões e Sub-regiões (sem clientes): região sem sub-regiões e sub-regiões incompletas
  for (const nome of REGIOES_EXTRAS) id.regiao[nome] = u.idDe(await u.api('POST', '/regiao', { nome }));
  for (const [nome, regiao, vendedor, cidades] of SUBREGIOES_EXTRAS) {
    await u.api('POST', '/subregiao', { nome, regiao_id: regiao ? id.regiao[regiao] : 0, vendedor_id: vendedor, cidades });
  }

  // Redes / grupos (os três primeiros ligados a um centro de custo; o vínculo é único por centro)
  id.rede = [];
  for (const [i, nome] of REDES.entries()) {
    const r = await u.api('POST', '/rede_grupo', { nome, email: u.emailDe(nome.replace(/^(Rede|Grupo) /, '')), centro_custo_id: i < 2 ? [5, 4][i] : null, ativo: i === 11 ? 'N' : 'S' });
    id.rede.push(u.idDe(r));
  }
  await u.api('PUT', `/rede_grupo/${id.rede[3]}`, { nome: 'Rede Casa Pronta', email: 'compras.casapronta@exemplo.com.br', centro_custo_id: null, ativo: 'S' });
  await u.api('PUT', `/rede_grupo/${id.rede[14]}`, { nome: 'Clube do Instalador', email: 'clube.instalador@exemplo.com.br', centro_custo_id: null, ativo: 'N' });

  // Clientes: 24 pessoas físicas e 16 jurídicas
  id.cliente = [];
  let emp = 0;
  for (let i = 0; i < 40; i++) {
    const pj = emp < EMPRESAS_CLIENTES.length && (i % 5 === 1 || i % 5 === 3 || i >= 38);
    const end = endereco();
    const sub = id.sub.find((s) => s.cidades.includes(end.ibge)) || id.sub[0];
    let corpo;
    if (pj) {
      const [razao, fantasia] = EMPRESAS_CLIENTES[emp++];
      corpo = { tipo: 'J', doc: u.cnpj(), nome: razao, apelido: fantasia, rg: u.chance(0.6) ? u.digitos(8) + '-' + u.digitos(2) : 'ISENTO', telefone: u.fixo(), celular: u.celular(), email: u.emailDe(fantasia) };
    } else {
      const nome = pessoa();
      corpo = { tipo: 'F', doc: u.cpf(), nome, apelido: nome.split(' ')[0], rg: `${u.digitos(1)}.${u.digitos(3)}.${u.digitos(3)}-${u.digitos(1)}`, telefone: u.chance(0.3) ? u.fixo() : '', celular: u.celular(), email: u.emailDe(nome) };
    }
    Object.assign(corpo, {
      telefone_res: '', email_fiscal: pj ? corpo.email.replace('@', '.nfe@') : '', site: '', cep: end.cep, endereco: end.endereco, numero: end.numero, complemento: u.chance(0.2) ? 'Sala ' + u.inteiro(1, 30) : '',
      bairro: end.bairro, cidade: end.cidade, estado: 'PR', codigo_ibge: end.ibge, pais: 'Brasil', ativo: i % 9 === 8 ? 'N' : 'S',
      vendedor_id: i % 4 === 0 ? 1 : 2, rede_grupo_id: pj && u.chance(0.6) ? u.escolher(id.rede.slice(0, 11)) : 0, subregioes: [sub.codigo],
      contatos: pj ? [{ nome: pessoa(), setor: u.escolher(['Compras', 'Financeiro', 'Obra', 'Gerência']), telefone: '', celular: u.celular(), email: '', observacoes: '' }] : [],
    });
    corpo.contatos.forEach((c) => { c.email = u.emailDe(c.nome); });
    const r = await u.api('POST', '/cliente', corpo);
    id.cliente.push({ codigo: u.idDe(r), corpo });
  }
  for (const k of [0, 5, 12]) {
    const c = id.cliente[k];
    await u.api('PUT', `/cliente/${c.codigo}`, { celular: u.celular(), email: c.corpo.email, numero: String(u.inteiro(10, 999)) }, { tolerar: true });
  }
  await u.api('PUT', `/cliente/${id.cliente[3].codigo}`, { ativo: 'N' }, { tolerar: true });

  // Fornecedores
  id.fornecedor = [];
  for (const [i, [razao, fantasia, ativ]] of FORNECEDORES.entries()) {
    const end = u.chance(0.5) ? endereco() : { ...u.escolher([
      { ibge: 4106902, cidade: 'Curitiba', bairro: 'Cidade Industrial', cep: '81290-' + u.digitos(3), estado: 'PR' },
      { ibge: 3550308, cidade: 'São Paulo', bairro: 'Vila Leopoldina', cep: '05083-' + u.digitos(3), estado: 'SP' },
      { ibge: 4209102, cidade: 'Joinville', bairro: 'Distrito Industrial', cep: '89219-' + u.digitos(3), estado: 'SC' },
      { ibge: 3509502, cidade: 'Campinas', bairro: 'Jardim Santa Mônica', cep: '13082-' + u.digitos(3), estado: 'SP' },
    ]), endereco: u.escolher(RUAS), numero: String(u.inteiro(100, 5000)) };
    const corpo = {
      razao_social: razao, nome_fantasia: fantasia, fis_jur: 'J', regime_tribut: u.escolher(['N', 'S', 'N']), ativ_empr: ativ, cnpj: u.cnpj(),
      contrib: ativ === 'P' ? 'N' : 'S', para_consumo: 'N', inscricao: ativ === 'P' ? '' : u.digitos(8) + '-' + u.digitos(2), suframa: '',
      cod_cidade_ibge: String(end.ibge), ativo: i === 25 || i === 29 ? 'N' : 'S', telefone: end.estado === 'PR' ? u.fixo() : `(${end.estado === 'SP' ? '11' : '47'}) 3${u.digitos(3)}-${u.digitos(4)}`,
      celular: u.chance(0.5) ? u.celular() : '', email: u.emailDe(fantasia), cep: end.cep, endereco: end.endereco, numero: end.numero, bairro: end.bairro,
      complemento: '', cidade: end.cidade, estado: end.estado, pais: '1058', taf: '', regestadual: '',
      cnae: '', cliente_copia_id: '', transportadora_id: '', rede_grupo_id: '', depart_id: '', centro_custo_id: '', projeto_id: '', atividade_id: '',
      observacoes: i === 0 ? 'Entrega às terças e quintas. Pedido mínimo de 100 sacos.' : '', observacoes2: '', prazo_entrega_estado: [],
      banco: '', agencia: '', conta: '', titular: '', chave_pix: '', email_compra_automatica: '', prev_entrega_compra_automatica: '',
      forma_pgto_compra_automatica_id: '', tipo_pgto_compra_automatica_id: '', marketplaces: [], transportadora_mercos: [], percentual_split: '',
      tipo_pagamento_split_id: '', plano_financeiro_split_id: '', centro_custo_split_id: '', projetoatividade_ct_receb_split: 'N', projeto_split_id: '', atividade_split_id: '',
    };
    const r = await u.api('POST', '/fornecedor', corpo);
    id.fornecedor.push({ codigo: u.idDe(r), corpo });
  }
  for (const k of [0, 6, 18]) {
    const f = id.fornecedor[k];
    await u.api('PUT', `/fornecedor/${f.codigo}`, { ...f.corpo, telefone: u.fixo(), email: f.corpo.email.replace('@', '.vendas@') }, { tolerar: true });
  }
  await u.api('PUT', `/fornecedor/${id.fornecedor[21].codigo}`, { ...id.fornecedor[21].corpo, ativo: 'N', observacoes: 'Contrato encerrado.' }, { tolerar: true });

  ctx.pessoas = id;
  Object.assign(ctx.contagem, { regioes: REGIOES.length + REGIOES_EXTRAS.length, subregioes: SUBREGIOES.length + SUBREGIOES_EXTRAS.length, redes_grupos: REDES.length, clientes: id.cliente.length, fornecedores: id.fornecedor.length });
}

module.exports = { gerar, pessoa };
