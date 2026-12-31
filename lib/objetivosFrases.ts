// Una frase por día al fichar (Gonzalo, 31/12): consejos concretos para atender y vender, sin
// motivación barata ni preguntas ambiguas, y abajo el porqué en una oración corta para que no lo
// salteen. [lo que hay que hacer, lo que va en amarillo, por qué]. {n} = el nombre de quien entra.
export const FRASES_DEL_DIA: [string, string, string][] = [
  ["Saludá a todos los que entran.", "«Hola, ¿cómo estás? Soy {n}.»", "Con tu nombre, el cliente entra en confianza y te pregunta más."],
  ["Quien entra a mirar todavía no decidió.", "Ahí empezás vos.", "Si le mostrás algo que le sirve, puede comprarlo hoy."],
  ["No digas «¿algo más?».", "Decí: «¿Probaste estas barritas?»", "A «¿algo más?» casi todos contestan que no."],
  ["Preguntale para quién es.", "«¿Es para vos o para regalar?»", "Para un regalo se recomienda otra cosa."],
  ["Lleva granola: ofrecele miel.", "«Con esa granola queda muy bien esta miel.»", "Si los productos van juntos, siente que lo ayudás."],
  ["Nadie vuelve por una góndola.", "Vuelven por cómo los atendieron.", "El producto está en otros locales. Tu atención, no."],
  ["Cuando entra alguien, dejá el celular.", "Primero el cliente.", "Si te ve ocupado, no pregunta y se va."],
  ["Primero preguntá y después recomendá.", "Así le ofrecés lo que le sirve.", "Si no, podés ofrecerle algo que no le gusta."],
  ["Mostrale dos opciones.", "Con muchas, le cuesta elegir.", "El que no se decide dice «después vuelvo»."],
  ["Una buena pregunta", "vende más que diez explicaciones.", "Con la respuesta ya sabés qué ofrecerle."],
  ["Ofrecé antes de que pague.", "En el tótem, acercate cuando ya eligió.", "Cuando ya pagó, es difícil que sume algo."],
  ["Si duda entre dos, recomendale uno.", "«Para lo que buscás, llevá este.»", "Si le decís «los dos son buenos», sigue dudando."],
  ["Dale el producto en la mano.", "Que lo vea de cerca.", "Al tenerlo, es más fácil que se lo lleve."],
  ["Escuchá hasta el final.", "Casi siempre te dicen qué necesitan.", "Si lo cortás, te perdés el dato que te hacía vender."],
  ["Si no sabés la respuesta, decile la verdad.", "«No lo sé, ya te lo averiguo.»", "Con la comida no se inventa: puede ser alérgico o celíaco."],
  ["Lleva café: ofrecele un alfajor.", "«Este alfajor va muy bien con el café.»", "Es más fácil sumar algo que se come en el momento."],
  ["Dejalo mirar un ratito.", "Después acercate y ofrecele ayuda.", "Si vas enseguida, te dice «estoy mirando» y se cierra."],
  ["Ofrecer no es molestar.", "Es mostrar algo que quizás no vieron.", "Si no se lo mostrás, se va sin saber que lo tenemos."],
  ["Si le parece caro, mostrale uno más chico.", "Así lo puede probar.", "Si le gusta, después vuelve por el grande."],
  ["Preguntale para qué lo quiere.", "«¿Es para el desayuno o para picar?»", "Así sabés qué mostrarle y no perdés tiempo."],
  ["Si agarró un producto, hablale de ese.", "Es el que le interesa.", "Ya te mostró qué quiere: no lo distraigas con otro."],
  ["Recomendá lo que vos te llevarías.", "Se nota enseguida.", "Cuando algo te gusta de verdad, te creen."],
  ["Ofrecé un solo producto.", "Si dice que no, agradecé y listo.", "Si insistís, se siente presionado y no vuelve."],
  ["Contale cuándo usarlo.", "«Esta barrita es cómoda para llevar al gimnasio.»", "Así se imagina usándolo, y ahí lo quiere."],
  ["Saludá primero.", "Lo demás sale más fácil.", "Si ya lo saludaste, después te escucha mejor."],
  ["Si hay un combo, decile cuánto ahorra.", "La diferencia en pesos convence más.", "«Es más barato» no se recuerda. Un número, sí."],
  ["Si ya decidió, no expliques más.", "Acompañalo a pagar.", "Si seguís hablando, lo podés hacer dudar."],
  ["Lo que hacés con el local vacío", "se nota cuando se llena.", "Con la góndola lista, después solo te ocupás de atender."],
  ["Antes de cobrar, revisá que lleve todo.", "«¿Encontraste todo lo que buscabas?»", "A veces no encontró algo y no te lo dice."],
  ["Conocés estos productos.", "Esa es tu ventaja, usala.", "El cliente no sabe cuál elegir. Vos sí."],
  ["Despedí bien también al que no compró.", "«Gracias por pasar, te esperamos.»", "Si se va contento, vuelve cuando lo necesite."],
  ["Aprendé un producto nuevo por turno.", "Lo que conocés, lo vendés mejor.", "Con saber para qué sirve, ya lo podés recomendar."],
  ["Invitalo a volver.", "«Después contame qué te pareció.»", "Le das un motivo para venir otra vez."],
  ["Un cliente bien atendido hoy", "es el que vuelve la semana que viene.", "Que vuelva es más fácil que conseguir uno nuevo."],
];

/** La de hoy, distinta para cada uno, sin repetir hasta dar toda la vuelta. */
export function fraseDelDia(fecha: string, indice: number, nombre: string) {
  const dia = Math.floor(new Date(`${fecha}T12:00:00Z`).getTime() / 86400000);
  const n = FRASES_DEL_DIA.length;
  // El 1/1/2027 arranca por la primera (el saludo); la otra persona va media vuelta adelante.
  const f = FRASES_DEL_DIA[(((dia - 20819 + indice * Math.floor(n / 2)) % n) + n) % n];
  return f.map((x) => x.replace("{n}", nombre)) as [string, string, string];
}
