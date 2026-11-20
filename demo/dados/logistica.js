// Marcas e modelos de veículos, veículos da frota e motoristas (pela API demo, com auditoria).
const u = require('./util');
const { pessoa } = require('./pessoas');

const MARCAS = ['Volkswagen', 'Fiat', 'Ford', 'Mercedes-Benz', 'Volvo', 'Scania', 'Iveco', 'Renault', 'Chevrolet', 'Toyota', 'Hyundai', 'Honda', 'Mitsubishi', 'Nissan', 'Peugeot'];
const MODELOS = [
  ['Volkswagen', 'Delivery 9.170'], ['Volkswagen', 'Delivery Express'], ['Volkswagen', 'Saveiro Robust'], ['Volkswagen', 'Constellation 24.280'],
  ['Fiat', 'Strada Endurance'], ['Fiat', 'Fiorino Furgão'], ['Fiat', 'Ducato Cargo'], ['Ford', 'Cargo 816'], ['Ford', 'Ranger XL'],
  ['Mercedes-Benz', 'Accelo 1016'], ['Mercedes-Benz', 'Atego 2430'], ['Mercedes-Benz', 'Sprinter Furgão'], ['Volvo', 'VM 270'], ['Scania', 'P 320'],
  ['Iveco', 'Daily 35-150'], ['Iveco', 'Tector 240E30'], ['Renault', 'Master Furgão'], ['Renault', 'Kangoo Express'], ['Chevrolet', 'Montana'],
  ['Chevrolet', 'S10 LS'], ['Toyota', 'Hilux CD'], ['Hyundai', 'HR 2.5'], ['Honda', 'CG 160 Cargo'], ['Mitsubishi', 'L200 Triton'], ['Nissan', 'Frontier S'],
  ['Peugeot', 'Partner Rapid'],
];
// [marca, modelo, ano, combustível, rodado, carroceria, peso, tara, frota]
const VEICULOS = [
  ['Volkswagen', 'Delivery 9.170', '2021', 'DIESEL', '02', '01', 9000, 3600, 'C-01'], ['Mercedes-Benz', 'Accelo 1016', '2020', 'DIESEL', '02', '01', 10000, 3900, 'C-02'],
  ['Ford', 'Cargo 816', '2018', 'DIESEL', '02', '02', 8250, 3300, 'C-03'], ['Volkswagen', 'Constellation 24.280', '2022', 'DIESEL', '01', '01', 23000, 7900, 'C-04'],
  ['Iveco', 'Daily 35-150', '2023', 'DIESEL', '04', '02', 3500, 2100, 'U-01'], ['Fiat', 'Strada Endurance', '2023', 'BI-COMBUSTÍVEL', '05', '01', 1650, 1100, 'U-02'],
  ['Fiat', 'Fiorino Furgão', '2022', 'BI-COMBUSTÍVEL', '05', '02', 1600, 1080, 'U-03'], ['Volkswagen', 'Saveiro Robust', '2021', 'BI-COMBUSTÍVEL', '05', '01', 1700, 1150, 'U-04'],
  ['Renault', 'Master Furgão', '2020', 'DIESEL', '04', '02', 3500, 2050, 'U-05'], ['Hyundai', 'HR 2.5', '2019', 'DIESEL', '05', '01', 3600, 1950, 'U-06'],
  ['Mercedes-Benz', 'Atego 2430', '2024', 'DIESEL', '01', '05', 23000, 8100, 'C-05'], ['Chevrolet', 'S10 LS', '2022', 'DIESEL', '05', '00', 2900, 1950, 'A-01'],
  ['Toyota', 'Hilux CD', '2021', 'DIESEL', '05', '00', 2900, 2050, 'A-02'], ['Honda', 'CG 160 Cargo', '2023', 'GASOLINA', '06', '00', 300, 125, 'M-01'],
  ['Peugeot', 'Partner Rapid', '2024', 'BI-COMBUSTÍVEL', '05', '02', 1700, 1150, 'U-07'],
];
const CORES = [0xFFFFFF, 0xC0C0C0, 0x000000, 0x0000C0, 0xC00000, 0x808080];
const UFS = ['PR', 'PR', 'PR', 'PR', 'SP', 'SC'];
const letra = () => String.fromCharCode(65 + u.inteiro(0, 25));
const placa = () => `${letra()}${letra()}${letra()}${u.inteiro(0, 9)}${letra()}${u.digitos(2)}`;

async function gerar(ctx) {
  const id = { marca: {}, modelo: {}, veiculo: [], motorista: [] };
  for (const m of MARCAS) id.marca[m] = u.idDe(await u.api('POST', '/marca_veic', { descricao: m }));
  await u.api('PUT', `/marca_veic/${id.marca['Mercedes-Benz']}`, { descricao: 'Mercedes-Benz Caminhões' });
  await u.api('PUT', `/marca_veic/${id.marca.Peugeot}`, { descricao: 'Peugeot Utilitários' });
  for (const [marca, modelo] of MODELOS) id.modelo[modelo] = u.idDe(await u.api('POST', '/modelo_veic', { descricao: modelo, marca_id: id.marca[marca] }));
  await u.api('PUT', `/modelo_veic/${id.modelo['Delivery 9.170']}`, { descricao: 'Delivery 9.170 4x2' });
  await u.api('PUT', `/modelo_veic/${id.modelo['Cargo 816']}`, { descricao: 'Cargo 816 S' });

  const transportadora = ctx.pessoas.fornecedor[18].codigo; // Transportes Rápido Exemplo
  for (const [i, [marca, modelo, ano, combustivel, rodado, carroceria, peso, tara, frota]] of VEICULOS.entries()) {
    const terceiro = i === 3 || i === 10;
    const corpo = {
      placa: placa(), uf_placa: u.escolher(UFS), renavam: u.digitos(11), ano, cor: u.escolher(CORES), combustivel, frota,
      observacoes: terceiro ? 'Veículo de transportadora parceira para cargas fechadas.' : '', marca_id: id.marca[marca], modelo_id: id.modelo[modelo],
      cliente_id: 0, transportadora_id: terceiro ? transportadora : 0, device_id: 0, tipo_veiculo: 0, proprietario_id: terceiro ? transportadora : 0, reboque_proprietario_id: 0,
      tipo_proprietario: terceiro ? 1 : 3, peso, tara, controle_revisao: 'QUILOMETROS', tipo_rodado: rodado, tipo_carroceria: carroceria,
      proprietario_rntrc: terceiro ? u.digitos(8) : '', reboque_placa: '', reboque_uf: '', reboque_renavam: '', reboque_tipo_carroceria: '00',
      reboque_capacidade: 0, reboque_tara: 0, reboque_tipo_proprietario: '1', reboque_proprietario_rntrc: '',
    };
    const r = await u.api('POST', '/veiculos', corpo);
    id.veiculo.push({ codigo: u.idDe(r), corpo });
  }
  await u.api('PUT', `/veiculos/${id.veiculo[2].codigo}`, { observacoes: 'Baú com porta lateral. Revisão a cada 10.000 km.' }, { tolerar: true });
  await u.api('PUT', `/veiculos/${id.veiculo[5].codigo}`, { cor: 0xC0C0C0, frota: 'U-02A' }, { tolerar: true });

  const categorias = ['C', 'D', 'C', 'E', 'B', 'AB', 'C', 'D', 'B', 'AC', 'C', 'B', 'AD', 'E', 'B'];
  for (let i = 0; i < 15; i++) {
    const veiculos = i < 12 ? [id.veiculo[i].codigo] : [];
    if (i === 0) veiculos.push(id.veiculo[12].codigo);
    const validade = i === 4 ? u.dia(-20) : u.dia(u.inteiro(25, 1500)); // o 5º com a CNH vencida
    const corpo = { nome: pessoa(), cpf: u.cpf(), cnh: u.digitos(11), categoria: categorias[i], validade, veiculos };
    const r = await u.api('POST', '/motorista', corpo);
    id.motorista.push(u.idDe(r, 'id'));
  }
  await u.api('PUT', `/motorista/${id.motorista[1]}`, { categoria: 'E', validade: u.dia(900) }, { tolerar: true });
  await u.api('PUT', `/motorista/${id.motorista[13]}`, { veiculos: [id.veiculo[14].codigo] }, { tolerar: true });
  // Pesagem com o 3º motorista: motorista em uso não pode ser excluído (409). A pesagem só é lançada no desktop.
  if (await u.existeTabela('principal', 'cad_pesagem')) await u.inserir('principal', 'cad_pesagem', [{ MOTORISTA_ID: Number(id.motorista[2]) }]);

  ctx.logistica = id;
  Object.assign(ctx.contagem, { marcas_veiculos: MARCAS.length, modelos_veiculos: MODELOS.length, veiculos: VEICULOS.length, motoristas: 15 });
}

module.exports = { gerar };
